# Every 15 minutes (config/recurring.yml): failed jobs, recurring tasks that stopped running and
# missing required purges, emailed to OPS_ALERT_EMAIL at most once per problem per 6 hours. See
# JobHealthCheck.
class JobHealthCheckJob < ApplicationJob
  queue_as :default

  def perform
    outcome = JobHealthCheck.run
    Rails.logger.info("[JobHealthCheckJob] problems=#{outcome[:problems].size} emailed=#{outcome[:emailed].size}")
  end
end
