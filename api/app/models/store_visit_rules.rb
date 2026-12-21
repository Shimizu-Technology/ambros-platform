# Slice R4: the rules a member books a dated store visit under, kept on the site_settings row and
# changed on the Rewards shop's Rules tab (current.rewards_catalog: manage). With nothing configured
# they keep today's behavior exactly; the owner picks any change at the cutover rehearsal:
#   window_minutes  each visit window is this long (120: two hours, today's 10–12, 1–3, 4–6), cut
#                   from the store's pickup hours (StoreVisitSchedule.windows_for);
#   days_ahead      members can book through this many days after today, Guam (21);
#   same_day        members can book today too (false: from tomorrow, as today);
#   lead_minutes    no window may start sooner than this from now (0);
#   missed_policy   "refund" (today): a no-show refunds at once and a pickup nobody collected
#                   expires with its points back 7 days after its window; "hold": a missed visit
#                   keeps its points until staff rebook it, give them back or close it.
# Per-store rules (window capacity, closed dates) live on pickup_stores.
class StoreVisitRules
  COLUMNS = %i[rewards_visit_window_minutes rewards_visit_days_ahead rewards_visit_same_day
               rewards_visit_lead_minutes rewards_missed_visit_policy].freeze
  DEFAULTS = { window_minutes: 120, days_ahead: 21, same_day: false, lead_minutes: 0, missed_policy: "refund" }.freeze
  MISSED_POLICIES = %w[hold refund].freeze
  WINDOW_MINUTES_RANGE = (30..480)
  DAYS_AHEAD_RANGE = (1..60)
  LEAD_MINUTES_RANGE = (0..1440)

  attr_reader :window_minutes, :days_ahead, :same_day, :lead_minutes, :missed_policy

  # One small query for the columns (never the row's photos). The defaults before the row exists.
  def self.current
    row = SiteSetting.pick(*COLUMNS)
    row ? new(*row) : new(*DEFAULTS.values)
  end

  def initialize(window_minutes, days_ahead, same_day, lead_minutes, missed_policy)
    @window_minutes = window_minutes
    @days_ahead = days_ahead
    @same_day = same_day == true
    @lead_minutes = lead_minutes
    @missed_policy = missed_policy
  end

  # A missed visit keeps its points until staff act (the "hold" option; not the default).
  def hold_missed?
    missed_policy == "hold"
  end

  def as_json(*)
    { window_minutes: window_minutes, days_ahead: days_ahead, same_day: same_day, lead_minutes: lead_minutes,
      missed_policy: missed_policy }
  end
end
