# Slice N4: sends one campaign (EmailCampaignSender.run!). The only argument is the campaign id: no
# addresses in the queue. Safe to run more than once at a time (rows are split with SKIP LOCKED).
# Rows that hit a passing error are tried again after EmailCampaignSender::RETRY_WAIT.
class EmailCampaignSendJob < ApplicationJob
  queue_as :default

  def perform(campaign_id)
    outcome = EmailCampaignSender.run!(campaign_id)
    self.class.set(wait: EmailCampaignSender::RETRY_WAIT).perform_later(campaign_id) if outcome == :retry_later
  end
end
