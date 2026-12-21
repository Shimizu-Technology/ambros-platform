# The Rewards report (GET /api/v1/admin/rewards_report): the numbers the family asks about first,
# "how many members do we have?", and nothing about any one member. Counts and totals only: no
# member code, phone, email or name ever leaves here.
#
# One query per figure, whatever the data, so the report costs the same with 10 members or 10,000
# (spec/requests/api/v1/admin/rewards_report_spec.rb counts them):
#
#   members         members (active or paused), paused, joined this week
#   active          members who scanned or redeemed in the last 30 and 90 days
#   points          points members hold right now (the sum of their balances)
#   weeks           QR scans and the points they gave, this week and the 4 weeks before
#   batches         claims on the newest QR batches (only for people who can see QR batches)
#   promotions      scans of a promotion's brands while it ran
#   pickups         pickups booked, collected and no-show this week
#   drawings        entries and members in each recent, open or overdue prize drawing
#
# Weeks run Monday to Sunday, Guam time. "Members" leaves out closed accounts and sign-ups that
# never finished.
class RewardsReport
  MEMBER_STATUSES = %w[active suspended].freeze
  WEEKS_BACK = 4
  BATCH_LIMIT = 20
  PROMOTION_LIMIT = 20
  DRAWING_LIMIT = 20
  # Ended promotions and past drawings stay on the report this long.
  RECENT_DAYS = 90
  GUAM = RewardRedemption::GUAM_TIMEZONE

  def initialize(now: Time.current, include_batches: true)
    @now = now
    @include_batches = include_batches
    guam_now = now.in_time_zone(GUAM)
    @week_starts = guam_now.to_date.beginning_of_week.in_time_zone(GUAM)
  end

  def as_json(*)
    out = {
      generated_at: @now.iso8601,
      week_starts_on: @week_starts.to_date.iso8601,
      members: members,
      active: active,
      points_outstanding: points_outstanding,
      weeks: weeks,
      promotions: promotions,
      pickups_this_week: pickups_this_week,
      drawings: drawings
    }
    out[:batches] = batches if @include_batches
    out
  end

  private

  # A SELECT expression with its times bound as values (sanitize_sql_array), never interpolated.
  def bound_sql(expression, *values)
    Arel.sql(ActiveRecord::Base.sanitize_sql_array([ expression, *values.map(&:utc) ]))
  end

  def members
    row = ConsumerAccount.where(status: MEMBER_STATUSES).pick(
      Arel.sql("COUNT(*)"),
      Arel.sql("COUNT(*) FILTER (WHERE status = 'suspended')"),
      bound_sql("COUNT(*) FILTER (WHERE created_at >= ?)", @week_starts)
    )
    total, paused, new_this_week = row || [ 0, 0, 0 ]
    { total: total.to_i, paused: paused.to_i, new_this_week: new_this_week.to_i }
  end

  # A scan earns points and a redemption spends them; both are in the ledger. A prize pickup costs
  # nothing and has no ledger row, so it doesn't make someone active on its own.
  def active
    since30 = @now - 30.days
    since90 = @now - 90.days
    row = RewardLedgerEntry.joins(:consumer_account)
                           .where(consumer_accounts: { status: MEMBER_STATUSES })
                           .where(entry_kind: %w[qr_claim legacy_code_claim redemption], created_at: since90..)
                           .pick(
                             bound_sql("COUNT(DISTINCT reward_ledger_entries.consumer_account_id) " \
                                       "FILTER (WHERE reward_ledger_entries.created_at >= ?)", since30),
                             Arel.sql("COUNT(DISTINCT reward_ledger_entries.consumer_account_id)")
                           )
    last30, last90 = row || [ 0, 0 ]
    { last_30_days: last30.to_i, last_90_days: last90.to_i }
  end

  # What members could still spend. Closed accounts' points are gone, so they don't count.
  def points_outstanding
    RewardLedgerEntry.joins(:consumer_account).where(consumer_accounts: { status: MEMBER_STATUSES })
                     .sum(:delta_points).to_i
  end

  # This week first, then the 4 weeks before it, each Monday to Sunday in Guam. Weeks with no scans
  # show 0.
  def weeks
    first = @week_starts - WEEKS_BACK.weeks
    guam_week = "date_trunc('week', (reward_ledger_entries.created_at AT TIME ZONE 'UTC') AT TIME ZONE '#{GUAM}')::date"
    counted = RewardLedgerEntry.where(entry_kind: %w[qr_claim legacy_code_claim], created_at: first..)
                               .group(Arel.sql(guam_week))
                               .pluck(Arel.sql(guam_week), Arel.sql("COUNT(*)"), Arel.sql("COALESCE(SUM(delta_points), 0)"))
                               .to_h { |week, scans, points| [ week, [ scans.to_i, points.to_i ] ] }
    (0..WEEKS_BACK).map do |back|
      starts = (@week_starts - back.weeks).to_date
      scans, points = counted.fetch(starts, [ 0, 0 ])
      { week_starts_on: starts.iso8601, this_week: back.zero?, scans: scans, points_issued: points }
    end
  end

  def batches
    claimed_this_week = bound_sql("COUNT(reward_qr_codes.id) FILTER (WHERE reward_qr_codes.claimed_at >= ?)", @week_starts)
    RewardQrBatch.left_joins(:brand)
                 .joins("LEFT JOIN reward_qr_codes ON reward_qr_codes.reward_qr_batch_id = reward_qr_batches.id " \
                        "AND reward_qr_codes.claimed_at IS NOT NULL")
                 .group("reward_qr_batches.id", "brands.name")
                 .order(created_at: :desc, id: :desc).limit(BATCH_LIMIT)
                 .pluck(:id, :label, Arel.sql("brands.name"), :codes_count, :points_value, :voided_at, :expires_at,
                        :created_at, Arel.sql("COUNT(reward_qr_codes.id)"), claimed_this_week)
                 .map do |id, label, brand, codes, points, voided_at, expires_at, created_at, claimed, week|
      { id: id, label: label, brand: brand, cards: codes.to_i, points_each: points.to_i,
        claimed: claimed.to_i, claimed_this_week: week.to_i,
        status: voided_at ? "voided" : (expires_at <= @now ? "expired" : "live"),
        created_at: created_at.iso8601 }
    end
  end

  # A promotion has brands, not QR batches, so its claims are the scans of cards for its brands
  # while it ran. A scan can count for two promotions that share a brand and dates.
  def promotions
    joins = <<~SQL.squish
      LEFT JOIN promotion_brands ON promotion_brands.promotion_id = promotions.id
      LEFT JOIN reward_qr_batches ON reward_qr_batches.brand_id = promotion_brands.brand_id
      LEFT JOIN reward_qr_codes ON reward_qr_codes.reward_qr_batch_id = reward_qr_batches.id
        AND reward_qr_codes.claimed_at >= promotions.starts_at AND reward_qr_codes.claimed_at < promotions.ends_at
    SQL
    Promotion.joins(joins)
             .where(ends_at: (@now - RECENT_DAYS.days)..)
             .group(:id)
             .order(starts_at: :desc, id: :desc).limit(PROMOTION_LIMIT)
             .pluck(:id, :title, :starts_at, :ends_at, :active,
                    Arel.sql("COUNT(reward_qr_codes.id)"), Arel.sql("COUNT(DISTINCT reward_qr_codes.claimed_by_consumer_id)"))
             .map do |id, title, starts_at, ends_at, active, claims, members|
      { id: id, title: title, starts_at: starts_at.iso8601, ends_at: ends_at.iso8601,
        status: promotion_status(active, starts_at, ends_at), claims: claims.to_i, members: members.to_i }
    end
  end

  def promotion_status(active, starts_at, ends_at)
    return "ended" if ends_at <= @now
    return "hidden" unless active

    starts_at > @now ? "upcoming" : "running"
  end

  def pickups_this_week
    since = @week_starts
    row = RewardRedemption.where(kind: "pickup").pick(
      bound_sql("COUNT(*) FILTER (WHERE created_at >= ?)", since),
      bound_sql("COUNT(*) FILTER (WHERE status = 'fulfilled' AND id_checked_at >= ?)", since),
      bound_sql("COUNT(*) FILTER (WHERE status = 'no_show' AND no_show_at >= ?)", since),
      Arel.sql("COUNT(*) FILTER (WHERE status = 'pending_pickup')")
    )
    booked, collected, no_show, waiting = row || [ 0, 0, 0, 0 ]
    { booked: booked.to_i, collected: collected.to_i, no_show: no_show.to_i, waiting_now: waiting.to_i }
  end

  # Drawings with a draw date in the last RECENT_DAYS, no draw date yet, or still waiting to be
  # drawn however late (never dropped while nobody has drawn them). Latest draw date first, those
  # with no date at the top. Called-off drawings refunded everyone, so their entries don't count.
  #   hidden           not shown in the shop (a draft or a hidden one): it takes no entries
  #   open             shown, before its draw date
  #   waiting_to_draw  shown, the draw date has passed, nobody has drawn it yet
  #   drawn / called_off
  def drawings
    entries = "reward_redemptions.kind = 'raffle_entry' AND reward_redemptions.status = 'entered'"
    waiting = "reward_items.active AND reward_items.drawing_drawn_at IS NULL AND reward_items.drawing_called_off_at IS NULL"
    RewardItem.where(kind: "raffle")
              .where("#{waiting} OR reward_items.draw_at IS NULL OR reward_items.draw_at >= ?", @now - RECENT_DAYS.days)
              .joins("LEFT JOIN reward_redemptions ON reward_redemptions.reward_item_id = reward_items.id AND #{entries}")
              .group(:id)
              .order(Arel.sql("reward_items.draw_at DESC NULLS FIRST, reward_items.id DESC")).limit(DRAWING_LIMIT)
              .pluck(:id, :title, :active, :draw_at, :drawing_drawn_at, :drawing_called_off_at,
                     Arel.sql("COALESCE(SUM(reward_redemptions.entries), 0)"),
                     Arel.sql("COUNT(DISTINCT reward_redemptions.consumer_account_id)"))
              .map do |id, title, active, draw_at, drawn_at, called_off_at, entry_count, members|
      { id: id, title: title, draw_at: draw_at&.iso8601,
        status: drawing_status(active, draw_at, drawn_at, called_off_at),
        entries: entry_count.to_i, members: members.to_i }
    end
  end

  def drawing_status(active, draw_at, drawn_at, called_off_at)
    return "called_off" if called_off_at
    return "drawn" if drawn_at
    return "hidden" unless active

    draw_at && draw_at <= @now ? "waiting_to_draw" : "open"
  end
end
