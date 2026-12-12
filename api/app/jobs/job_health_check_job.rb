# Every 15 minutes (config/recurring.yml): failed jobs, recurring tasks that stopped running and
# missing required purges, emailed to OPS_ALERT_EMAIL at most once per problem per 6 hours. See
# JobHealthCheck.
class JobHealthCheckJob < ApplicationJob
  queue_as :default

  # A failure of the check itself is reported to Sentry when it's on (and stays a failed job, which
  # the next run reports); GET /up/deep fails once no run has finished cleanly for 45 minutes.
  def perform
    outcome = JobHealthCheck.run
    Rails.logger.info("[JobHealthCheckJob] problems=#{outcome[:problems].size} emailed=#{outcome[:emailed].size}")
  rescue StandardError => e
    Sentry.capture_exception(e) if Sentry.initialized?
    raise
  end
end
