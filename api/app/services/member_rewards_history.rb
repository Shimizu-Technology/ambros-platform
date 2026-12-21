# A member's own points history for the Current Guam app (slice M5): their ledger rows, newest
# first, each in plain words. Staff adjustments say "Adjusted by Current Guam: <reason>" and never
# carry the staff note or the staff member's name (those stay in the admin's AdminMemberHistory).
#
# Rows a member didn't cause themselves (a missed or expired pickup, a staff cancel, a staff
# adjustment) also carry a `notice`: one sentence the app shows once, the next time it opens.
class MemberRewardsHistory
  PER_PAGE = 25
  TIMEZONE = "Pacific/Guam".freeze

  def initialize(account)
    @account = account
  end

  # [rows, next_cursor]. The cursor is the last row's id; rows are this member's only, so a cursor
  # can never reach anyone else's.
  def page(before: nil)
    scope = @account.reward_ledger_entries
                    .includes({ reward_qr_code: { reward_qr_batch: :brand } },
                              { reward_redemption: %i[reward_item pickup_store] })
                    .order(id: :desc)
    scope = scope.where(id: ...before) if before
    rows = scope.limit(PER_PAGE + 1).to_a
    more = rows.size > PER_PAGE
    rows = rows.first(PER_PAGE)
    [ rows.map { |entry| row(entry) }, more ? rows.last.id.to_s : nil ]
  end

  private

  def row(entry)
    redemption = entry.reward_redemption
    {
      id: entry.id,
      kind: entry.entry_kind,
      points: entry.delta_points,
      title: title(entry, redemption),
      detail: detail(entry, redemption),
      notice: notice(entry, redemption),
      visit: visit(entry, redemption),
      created_at: entry.created_at.iso8601
    }
  end

  # Slice R4: the store visit booked with this pickup (on the row that spent the points): store,
  # address, Guam day and window, and whether it's still waiting or was missed.
  def visit(entry, redemption)
    return nil unless entry.entry_kind == "redemption" && redemption&.kind == "pickup" && redemption.pickup_date

    store = redemption.pickup_store
    {
      store_name: store&.name, address: store&.address, date: redemption.pickup_date.iso8601,
      window_label: redemption.window_label,
      status: redemption.pending_pickup? && redemption.visit_missed? ? "missed" : redemption.status
    }
  end

  def title(entry, redemption)
    case entry.entry_kind
    when "legacy_code_claim"
      "Scanned a printed Rewards code"
    when "legacy_opening_balance", "legacy_adjustment", "legacy_reversal"
      entry.reason
    when "qr_claim"
      brand = entry.reward_qr_code&.reward_qr_batch&.brand
      brand ? "Scanned a #{brand.name} card" : "Scanned a QR card"
    when "redemption"
      if redemption&.kind == "raffle_entry"
        "#{entries_words(redemption.entries)} in the #{item_title(redemption)} drawing"
      else
        "#{item_title(redemption)} pickup #{redemption&.confirmation_code}".strip
      end
    when "redemption_refund"
      return "Points back: #{item_title(redemption)} drawing called off" if redemption&.kind == "raffle_entry"

      "Points back: #{item_title(redemption)} pickup"
    when "staff_adjustment"
      RewardLedgerEntry.adjustment_words(entry.adjustment_reason)
    else
      "Points changed"
    end
  end

  # The pickup's status in words, on the row that spent the points, so one row tells the story.
  def detail(entry, redemption)
    return nil if redemption.nil?

    if entry.entry_kind == "redemption_refund"
      return refund_words(redemption)
    end
    if entry.entry_kind == "redemption" && redemption.kind == "raffle_entry"
      return redemption.status == "cancelled" ? "Drawing called off: points returned #{day(redemption.cancelled_at)}" : nil
    end
    return nil unless entry.entry_kind == "redemption" && redemption.kind == "pickup"

    case redemption.status
    when "pending_pickup"
      store = redemption.pickup_store&.name || "the store"
      if redemption.visit_missed?
        "Visit missed at #{store}. Your points are held: ask the store to book a new time"
      else
        "Visit #{redemption.pickup_date&.strftime("%a, %b %-d")}, #{redemption.window_label} at #{store}"
      end
    when "fulfilled"
      "Picked up #{day(redemption.id_checked_at)} at #{redemption.pickup_store&.name || "the store"}"
    when "no_show", "expired", "cancelled"
      refund_words(redemption)
    end
  end

  def refund_words(redemption)
    return "Drawing called off: points returned #{day(redemption.cancelled_at)}" if redemption.kind == "raffle_entry"

    case redemption.status
    when "no_show" then "Missed: points returned #{day(redemption.no_show_at)}"
    when "expired" then "Not picked up in time: points returned #{day(redemption.expired_at)}"
    when "cancelled"
      who = redemption.cancel_source == "staff" ? "Cancelled by Current Guam" : "You cancelled"
      "#{who}: points returned #{day(redemption.cancelled_at)}"
    end
  end

  def notice(entry, redemption)
    case entry.entry_kind
    when "staff_adjustment"
      points = entry.delta_points
      verb = points.positive? ? "added" : "took off"
      reason = RewardLedgerEntry::ADJUSTMENT_REASONS.fetch(entry.adjustment_reason.to_s, "other")
      "Current Guam #{verb} #{points_words(points.abs)} (#{reason})."
    when "redemption_refund"
      back = "#{points_words(entry.delta_points)} #{entry.delta_points == 1 ? "is" : "are"} back."
      return "Current Guam called off the #{item_title(redemption)} drawing. #{back}" if redemption&.kind == "raffle_entry"

      pickup = "#{item_title(redemption)} pickup"
      case redemption&.status
      when "no_show" then "You missed your #{pickup}. #{back}"
      when "expired" then "Your #{pickup} expired. #{back}"
      when "cancelled"
        "Current Guam cancelled your #{pickup}. #{back}" if redemption.cancel_source == "staff"
      end
    end
  end

  def item_title(redemption)
    redemption&.reward_item&.title || "Rewards"
  end

  def entries_words(count)
    count == 1 ? "1 entry" : "#{count} entries"
  end

  def points_words(count)
    count == 1 ? "1 point" : "#{count} points"
  end

  def day(time)
    time ? time.in_time_zone(TIMEZONE).strftime("%b %-d") : ""
  end
end
