# Which admin records the public websites show right now (slice F0), so the admin's "See it on
# the website" link only appears when the public page would open. Each answer reuses the scope the
# matching public controller uses, never a copy of its rules, and costs one query per list (two for
# events, one per site):
#
#   brand          Brand.publicly_visible (active brand in an active category; no samples in production)
#                  -> Public::BrandsController#show
#   job posting    JobPosting.publicly_open (open, before closes_at; no samples in production)
#                  -> Public::JobsController#show
#   promotion      Promotion.publicly_visible, running now (Current's PromoLanding opens only those)
#   announcement   Announcement.currently_live, for every island or an active island
#                  -> Public::AnnouncementsController#index and Public::BranchesController#show
#   reward item    RewardItem.publicly_visible (shown; no samples in production)
#                  -> Public::RewardsCatalogController (Current's Shop all, one category per page)
#   event          ambros:  CuratedEvent.publicly_visible.for_site_scope("ambros") -> Public::EventsController#show
#                  current: CuratedEvent.publicly_visible.for_site_scope("current"), starting today or later
#                           (Guam), the rule Current's Events list applies (apps/current/src/lib/events.ts)
module PublicVisibility
  GUAM = "Pacific/Guam".freeze

  module_function

  def brand_ids(ids)
    pluck_set(Brand.publicly_visible, ids)
  end

  def job_posting_ids(ids)
    pluck_set(JobPosting.publicly_open.unscope(:order), ids)
  end

  def reward_item_ids(ids)
    pluck_set(RewardItem.publicly_visible, ids)
  end

  def promotion_ids(ids, now: Time.current)
    pluck_set(Promotion.publicly_visible.not_ended(at: now).where(starts_at: ..now), ids)
  end

  def announcement_ids(ids, now: Time.current)
    live = Announcement.currently_live(now)
                       .where("announcements.branch_id IS NULL OR announcements.branch_id IN (?)", Branch.active.select(:id))
    pluck_set(live, ids)
  end

  # { ambros: Set, current: Set }
  def event_ids(ids, now: Time.current)
    start_of_guam_day = now.in_time_zone(GUAM).beginning_of_day
    {
      ambros: pluck_set(upcoming_events(now).for_site_scope("ambros"), ids),
      current: pluck_set(upcoming_events(now).for_site_scope("current").where(starts_at: start_of_guam_day..), ids)
    }
  end

  # CuratedEvent.publicly_visible (active; no samples in production) with its upcoming rule at `now`.
  def upcoming_events(now)
    CuratedEvent.publicly_visible(include_past: true).upcoming(at: now)
  end

  def pluck_set(relation, ids)
    ids = Array(ids).compact
    return Set.new if ids.empty?

    relation.where(id: ids).pluck(:id).to_set
  end
end
