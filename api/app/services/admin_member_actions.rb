# Members (slice M2): what staff can change about one member after an exact lookup.
#
#   adjust_points!  current.member_points: manage. One staff_adjustment ledger row with a reason
#                   and a note. Never takes the balance below zero; at most ±250 a time for anyone
#                   but an Owner; a request key turns a double tap into one adjustment.
#   suspend!        current.member_accounts: manage. Pauses the account: sessions revoked, sign-in
#                   codes refused, claims and redemptions refused (they all require active). Can
#                   also cancel the member's waiting pickups, points back.
#   unsuspend!      current.member_accounts: manage. Back to active.
#
# Closing an account for a member is ConsumerAccountClosure with the staff member.
#
# Every write runs inside ConsumerAuthLock.for_account (the member's advisory lock, then the
# account row FOR UPDATE), the same lock every points and sign-in path takes first. So an
# adjustment, a redemption, a QR claim, a refund and a pause for one member run one at a time, and
# each reads the balance only after it holds the lock. Only active and suspended accounts can be
# changed here: a closed account or one that never finished signing up reads "No member found".
class AdminMemberActions
  NON_OWNER_LIMIT = 250
  OWNER_LIMIT = 100_000 # the database CHECK's bound
  NOTE_MAX = 500
  REQUEST_KEY_FORMAT = /\A[A-Za-z0-9_-]{8,64}\z/
  # Fired once an adjustment holds the member's lock (the race specs use it).
  ADJUST_LOCKED_EVENT = "locked.admin_member_actions.adjust".freeze

  Adjusted = Data.define(:entry, :balance, :replayed)

  class Refused < StandardError
    attr_reader :code, :status

    def initialize(code, status, message)
      @code = code.to_s
      @status = status
      super(message)
    end
  end

  REFUSALS = {
    member_not_found: [ :not_found, "No member found. Check the number or code and try again." ],
    invalid_points: [ :unprocessable_content, "Type a whole number of points, like 50 or -50. It can't be 0." ],
    over_limit: [ :unprocessable_content, "You can change at most #{NON_OWNER_LIMIT} points at a time. Ask an Owner for more." ],
    owner_over_limit: [ :unprocessable_content, "That's too many points for one change." ],
    invalid_reason: [ :unprocessable_content, "Pick a reason." ],
    note_required: [ :unprocessable_content, "Add a short note saying what happened." ],
    note_too_long: [ :unprocessable_content, "Keep the note under 500 characters." ],
    invalid_request_key: [ :unprocessable_content, "Something went wrong. Close this and try again." ],
    request_key_reused: [ :conflict, "That change was already saved with different details. Close this and try again." ],
    would_go_negative: [ :unprocessable_content, "That would take their points below zero." ],
    suspend_reason_required: [ :unprocessable_content, "Say why you're pausing this account." ],
    suspend_reason_too_long: [ :unprocessable_content, "Keep the reason under 300 characters." ],
    already_suspended: [ :conflict, "This account is already paused." ],
    not_suspended: [ :conflict, "This account isn't paused." ]
  }.freeze

  class << self
    def adjust_points!(account:, staff_user:, owner:, points:, reason:, note:, request_key:, request_id: nil, now: nil)
      points = strict_points(points)
      limit = owner ? OWNER_LIMIT : NON_OWNER_LIMIT
      refuse!(owner ? :owner_over_limit : :over_limit) if points.abs > limit
      reason = reason.to_s
      refuse!(:invalid_reason) unless RewardLedgerEntry::ADJUSTMENT_REASONS.key?(reason)
      note = note.to_s.strip
      refuse!(:note_required) if note.empty?
      refuse!(:note_too_long) if note.length > NOTE_MAX
      request_key = request_key.to_s
      refuse!(:invalid_request_key) unless REQUEST_KEY_FORMAT.match?(request_key)

      ConsumerAuthLock.for_account(account, now: now) do |locked, at|
        refuse!(:member_not_found) unless changeable?(locked)
        ActiveSupport::Notifications.instrument(ADJUST_LOCKED_EVENT, consumer_account_id: locked.id)

        # Under the member lock, so a double tap's second request sees the first one's row. The
        # unique idempotency_key backs this up.
        key = RewardLedgerEntry.staff_adjustment_key(locked.id, request_key)
        if (prior = RewardLedgerEntry.find_by(idempotency_key: key))
          same = prior.delta_points == points && prior.adjustment_reason == reason &&
                 prior.adjustment_note == note && prior.adjusted_by_staff_user_id == staff_user.id
          refuse!(:request_key_reused) unless same
          next Adjusted.new(entry: prior, balance: RewardLedgerEntry.balance_for(locked.id), replayed: true)
        end

        balance = RewardLedgerEntry.balance_for(locked.id)
        refuse!(:would_go_negative) if points.negative? && balance + points < 0

        entry = RewardLedgerEntry.create!(
          consumer_account_id: locked.id,
          entry_kind: "staff_adjustment",
          delta_points: points,
          idempotency_key: key,
          reason: RewardLedgerEntry.adjustment_words(reason),
          adjusted_by_staff_user_id: staff_user.id,
          adjustment_reason: reason,
          adjustment_note: note,
          created_at: at
        )
        # The note is staff's own words and may name someone, so the log keeps the reason only.
        AuditLog.record!(
          actor: staff_user, action: "member.points_adjusted", target_type: "ConsumerAccount", target_id: locked.id,
          metadata: { points: points, reason: reason, balance_after: balance + points }, request_id: request_id
        )
        Adjusted.new(entry: entry, balance: balance + points, replayed: false)
      end
    end

    # Returns how many waiting pickups it cancelled.
    def suspend!(account:, staff_user:, reason:, cancel_pickups:, request_id: nil, now: nil)
      reason = reason.to_s.strip
      refuse!(:suspend_reason_required) if reason.empty?
      refuse!(:suspend_reason_too_long) if reason.length > ConsumerAccount::SUSPENDED_REASON_MAX

      ConsumerAuthLock.for_account(account, now: now) do |locked, at|
        refuse!(:member_not_found) unless changeable?(locked)
        refuse!(:already_suspended) if locked.suspended?

        cancelled = cancel_pickups ? ConsumerAccountClosure.cancel_waiting_pickups!(locked, at, request_id, staff_user: staff_user) : 0
        locked.update!(status: "suspended", suspended_at: at, suspended_reason: reason,
                       suspended_by_staff_user_id: staff_user.id)
        locked.consumer_sessions.where(revoked_at: nil)
              .update_all(revoked_at: at, revoked_reason: "account_suspended", updated_at: at)
        locked.consumer_otp_challenges.delete_all
        AuditLog.record!(
          actor: staff_user, action: "member.suspended", target_type: "ConsumerAccount", target_id: locked.id,
          metadata: { cancelled_pickups: cancelled }, request_id: request_id
        )
        cancelled
      end
    end

    def unsuspend!(account:, staff_user:, request_id: nil, now: nil)
      ConsumerAuthLock.for_account(account, now: now) do |locked, at|
        refuse!(:member_not_found) unless changeable?(locked)
        refuse!(:not_suspended) unless locked.suspended?

        locked.update!(status: "active", suspended_at: nil, suspended_reason: nil, suspended_by_staff_user_id: nil,
                       reopened_at: at)
        AuditLog.record!(
          actor: staff_user, action: "member.unsuspended", target_type: "ConsumerAccount", target_id: locked.id,
          metadata: {}, request_id: request_id
        )
        nil
      end
    end

    private

    def changeable?(locked)
      locked.present? && (locked.active? || locked.suspended?)
    end

    # A JSON integer, or a string of digits with an optional sign. Never 0, never a fraction.
    def strict_points(value)
      points =
        case value
        when Integer then value
        when String then Integer(value.strip, 10, exception: false) if value.strip.match?(/\A[+-]?\d{1,7}\z/)
        end
      refuse!(:invalid_points) if points.nil? || points.zero?
      points
    end

    def refuse!(code)
      status, message = REFUSALS.fetch(code)
      raise Refused.new(code, status, message)
    end
  end
end
