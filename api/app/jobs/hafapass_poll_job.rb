# Polls HåfaPass's public upcoming events into unpublished `candidate` snapshots (spec §5).
# Scheduled in config/recurring.yml. With HAFAPASS_API_BASE_URL unset it does nothing. A HåfaPass
# outage (network error, timeout, non-2xx, bad JSON) is logged and the job finishes normally:
# Current Guam keeps serving promoted and internal curated events, which never depend on this.
class HafapassPollJob < ApplicationJob
  queue_as :default

  def perform(feed: HafapassEventsFeed.new)
    result = feed.fetch
    case result.status
    when :disabled
      nil
    when :outage
      Rails.logger.warn("[hafapass_poll] outage: #{result.error}; serving curated events only")
    else
      synced = HafapassSnapshotSync.call(result.events)
      Rails.logger.info("[hafapass_poll] synced #{synced} HåfaPass event(s) as candidates (#{result.status})")
    end
    result.status
  rescue ActiveRecord::ActiveRecordError => e
    Rails.logger.error("[hafapass_poll] could not store snapshots: #{e.class}")
    :outage
  end
end
