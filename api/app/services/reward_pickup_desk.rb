# The store counter's two actions on a Rewards pickup (p2.07, spec user story 25):
#
#   fulfill!  "ID checked, handed over": staff confirm they checked a photo ID showing 21 or older,
#             and the pickup records who checked it and when (id_checked_by_staff_user_id,
#             id_checked_at). No ID number or image is ever stored.
#   no_show!  The member never came. Allowed once the pickup window has ended, or earlier when
#             staff confirm the early no-show (override_window). Under the default "refund" rule
#             (today's behavior), or with return_points: true, the pickup closes as 'no_show' and
#             the points go back through RewardRedemptionRefund, like a cancel (a prize just closes).
#             Slice R4: under the optional "hold" rule this only marks the visit missed
#             (visit_missed_at): the pickup keeps waiting, and staff later rebook it
#             (RewardVisitReschedule) or close it with return_points: true.
#
# Both run under RewardRedemptionRefund.with_lock (member lock, then the redemption row), the same
# order as cancel and the expiry job, so exactly one transition ever wins:
#   * a second hand-over, or a no-show after a hand-over: 409 already_collected, naming who and when;
#   * a hand-over after a cancel, no-show or expiry: 422 not_collectable;
#   * a no-show after a cancel or expiry: 409 not_pending.
#
# A drawing winner's prize (slice D1) also takes the drawing's reward_items row FOR SHARE after the
# pickup row (member, pickup, item: the refund path's order) and is refused once the drawing is
# called off or the win was redrawn. RewardDrawingCallOff marks the call-off under that row FOR
# UPDATE and refuses once a prize was handed over, so a hand-over and a call-off never both win.
#
# Idempotency: each action carries the device's key (weak store Wi-Fi retries). The key is stored on
# the pickup with the action it made, so a retry with the same key returns the first answer (200,
# replayed) instead of acting or failing; the same key on the other action is refused (409).
class RewardPickupDesk
  Result = Data.define(:redemption, :replayed)
  # Fired once a prize's drawing row is held FOR SHARE and checked (the race specs use it).
  PRIZE_CHECKED_EVENT = "prize_checked.reward_pickup_desk".freeze
  GUAM = RewardRedemption::GUAM_TIMEZONE

  def self.fulfill!(redemption:, staff_user:, action_key:, id_checked:, request_id: nil, now: nil)
    key = checked_key(action_key)
    raise RewardRedemptionError.new(:id_check_required) unless id_checked == true

    RewardRedemptionRefund.with_lock(redemption, now: now) do |locked, at|
      raise RewardRedemptionError.new(:redemption_not_found) unless locked.pickup?

      replay = replay_for(locked, key, "fulfilled", staff_user)
      next replay if replay
      raise RewardRedemptionError.new(:already_collected, message: collected_sentence(locked)) if locked.status == "fulfilled"
      raise RewardRedemptionError.new(:not_collectable, message: closed_sentence(locked)) unless locked.pending_pickup?

      check_prize_still_won!(locked) if locked.prize?
      moved = RewardRedemption.where(id: locked.id, status: "pending_pickup").update_all(
        status: "fulfilled", id_checked_at: at, id_checked_by_staff_user_id: staff_user.id,
        staff_action_key: key, updated_at: at
      )
      raise RewardRedemptionError.new(:not_pending) unless moved == 1

      AuditLog.record!(
        actor: staff_user,
        action: "reward_redemption.fulfilled",
        target_type: "RewardRedemption",
        target_id: locked.id,
        metadata: { confirmation_code: locked.confirmation_code, reward_item_id: locked.reward_item_id,
                    pickup_store_id: locked.pickup_store_id, id_checked: true },
        request_id: request_id
      )
      Result.new(redemption: locked.reload, replayed: false)
    end
  end

  def self.no_show!(redemption:, staff_user:, action_key:, override_window: false, return_points: false,
                    request_id: nil, now: nil)
    key = checked_key(action_key)

    RewardRedemptionRefund.with_lock(redemption, now: now) do |locked, at|
      raise RewardRedemptionError.new(:redemption_not_found) unless locked.pickup?

      # Read under the lock, so a rule change saved meanwhile applies to this whole action.
      hold = return_points != true && StoreVisitRules.current.hold_missed?
      replay = replay_for(locked, key, "no_show", staff_user)
      next replay if replay
      raise RewardRedemptionError.new(:already_collected, message: collected_sentence(locked)) if locked.status == "fulfilled"
      raise RewardRedemptionError.new(:not_pending, message: closed_sentence(locked)) unless locked.pending_pickup?

      early = !locked.window_over?(at)
      # A missed visit already marked: a retry, or another device, sees it as it is.
      next Result.new(redemption: locked, replayed: true) if hold && locked.visit_missed?
      raise RewardRedemptionError.new(:window_not_over) if early && override_window != true && !locked.visit_missed?
      next mark_missed!(locked, at, staff_user: staff_user, early: early, request_id: request_id) if hold

      RewardRedemptionRefund.no_show_refund!(locked, at, staff_user: staff_user, action_key: key)
      AuditLog.record!(
        actor: staff_user,
        action: "reward_redemption.no_show",
        target_type: "RewardRedemption",
        target_id: locked.id,
        metadata: { confirmation_code: locked.confirmation_code, reward_item_id: locked.reward_item_id,
                    pickup_store_id: locked.pickup_store_id, refunded_points: RewardRedemptionRefund.refunded_points(locked),
                    before_window_end: early },
        request_id: request_id
      )
      Result.new(redemption: locked.reload, replayed: false)
    end
  end

  # Slice R4: the visit was missed, and its points stay held. The pickup keeps waiting (staff can
  # still hand it over, rebook it or close it); the expiry job leaves it alone. The device's key is
  # not stored: the pickup is still waiting, so a key kept here could later be replayed as another
  # action. A retry finds visit_missed_at set and answers as a replay (no_show! above).
  def self.mark_missed!(locked, at, staff_user:, early:, request_id:)
    moved = RewardRedemption.where(id: locked.id, status: "pending_pickup", visit_missed_at: nil)
                            .update_all(visit_missed_at: at, updated_at: at)
    raise RewardRedemptionError.new(:not_pending) unless moved == 1

    AuditLog.record!(
      actor: staff_user,
      action: "reward_redemption.visit_missed",
      target_type: "RewardRedemption",
      target_id: locked.id,
      metadata: { confirmation_code: locked.confirmation_code, reward_item_id: locked.reward_item_id,
                  pickup_store_id: locked.pickup_store_id, before_window_end: early },
      request_id: request_id
    )
    Result.new(redemption: locked.reload, replayed: false)
  end
  private_class_method :mark_missed!

  # Under the member and pickup locks already held: the drawing's row FOR SHARE (it waits for a
  # call-off in progress), then the win (its status only changes under the member lock we hold).
  def self.check_prize_still_won!(locked)
    item = RewardItem.lock("FOR SHARE").find_by(id: locked.reward_item_id)
    if item.nil? || item.drawing_called_off?
      raise RewardRedemptionError.new(:not_collectable, message: "This drawing was called off, so this prize can't be handed over.")
    end
    if RewardDrawingWinner.where(id: locked.reward_drawing_winner_id, status: "won").exists?
      ActiveSupport::Notifications.instrument(PRIZE_CHECKED_EVENT, reward_redemption_id: locked.id)
      return
    end

    raise RewardRedemptionError.new(:not_collectable, message: "This prize went to someone else, so it can't be handed over.")
  end
  private_class_method :check_prize_still_won!

  def self.checked_key(raw)
    key = raw.to_s.strip
    raise RewardRedemptionError.new(:invalid_request_key) unless RewardRedemption::ACTION_KEY_FORMAT.match?(key)

    key
  end
  private_class_method :checked_key

  # The same key again from the same staff member: the first answer if it made this action, a
  # refusal if it made the other. A key recorded by someone else is never replayed; the caller
  # then answers as for any other device (409 already collected / not pending).
  def self.replay_for(locked, key, status, staff_user)
    return nil unless locked.staff_action_key.present? && locked.staff_action_key == key
    return nil unless staff_user && recorded_actor_id(locked) == staff_user.id
    raise RewardRedemptionError.new(:action_key_reused) unless locked.status == status

    Result.new(redemption: locked, replayed: true)
  end

  def self.recorded_actor_id(locked)
    case locked.status
    when "fulfilled" then locked.id_checked_by_staff_user_id
    when "no_show" then locked.no_show_by_staff_user_id
    end
  end
  private_class_method :recorded_actor_id

  private_class_method :replay_for

  # "Already collected at 2:14 PM by Sam Example." (with the date when it wasn't today, Guam time).
  def self.collected_sentence(redemption)
    "Already collected #{when_words(redemption.id_checked_at)} by #{staff_words(redemption.id_checked_by_staff_user)}."
  end

  def self.closed_sentence(redemption)
    case redemption.status
    when "cancelled" then "This pickup was cancelled #{when_words(redemption.cancelled_at)}. The points went back to the member."
    when "expired" then "This pickup expired #{when_words(redemption.expired_at)}. The points went back to the member."
    when "no_show" then "This pickup was marked as a no-show #{when_words(redemption.no_show_at)}. The points went back to the member."
    else RewardRedemptionError::REFUSALS.fetch(:not_pending).last
    end
  end

  def self.when_words(time)
    return "earlier" if time.nil?

    local = time.in_time_zone(GUAM)
    clock = local.strftime("%-l:%M %p")
    local.to_date == Time.current.in_time_zone(GUAM).to_date ? "at #{clock}" : "on #{local.strftime('%b %-d')} at #{clock}"
  end

  def self.staff_words(staff)
    staff&.full_name.to_s.strip.presence || "a staff member"
  end
end
