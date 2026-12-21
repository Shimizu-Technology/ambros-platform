# Slice R4: the rules a member books a dated store visit under, kept on the site_settings row and
# changed on the Rewards shop's rules tab (current.rewards_catalog: manage). Defaults match how
# members book today:
#   window_minutes  each visit window is this long (120: two hours), cut from the store's pickup
#                   hours (StoreVisitSchedule.windows_for);
#   days_ahead      members can book from today (Guam) through this many days ahead (14);
#   lead_minutes    no window may start sooner than this from now (60: one hour);
#   missed_policy   "hold": a missed visit keeps its points until staff rebook it or give them
#                   back; "refund": a no-show refunds at once and a pickup nobody collected
#                   expires with its points back 7 days after its window.
# Per-store rules (window capacity, closed dates) live on pickup_stores.
class StoreVisitRules
  COLUMNS = %i[rewards_visit_window_minutes rewards_visit_days_ahead rewards_visit_lead_minutes
               rewards_missed_visit_policy].freeze
  DEFAULTS = { window_minutes: 120, days_ahead: 14, lead_minutes: 60, missed_policy: "hold" }.freeze
  MISSED_POLICIES = %w[hold refund].freeze
  WINDOW_MINUTES_RANGE = (30..480)
  DAYS_AHEAD_RANGE = (1..60)
  LEAD_MINUTES_RANGE = (0..1440)

  attr_reader :window_minutes, :days_ahead, :lead_minutes, :missed_policy

  # One small query for the four columns (never the row's photos). The defaults before the row exists.
  def self.current
    row = SiteSetting.pick(*COLUMNS)
    row ? new(*row) : new(*DEFAULTS.values)
  end

  def initialize(window_minutes, days_ahead, lead_minutes, missed_policy)
    @window_minutes = window_minutes
    @days_ahead = days_ahead
    @lead_minutes = lead_minutes
    @missed_policy = missed_policy
  end

  # A missed visit keeps its points until staff act (the default).
  def hold_missed?
    missed_policy == "hold"
  end

  def as_json(*)
    { window_minutes: window_minutes, days_ahead: days_ahead, lead_minutes: lead_minutes,
      missed_policy: missed_policy }
  end
end
