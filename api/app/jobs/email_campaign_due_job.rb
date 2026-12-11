# Slice N4, every minute: starts scheduled campaigns whose time has come, and picks up any campaign
# still "sending" with work left (a send job that died, or rows waiting to retry). Starting twice is
# harmless: EmailCampaignSender.start! only moves a scheduled campaign once, and send jobs share rows.
# Also clears Resend webhook ids older than ResendWebhookEvent::RETENTION.
class EmailCampaignDueJob < ApplicationJob
  queue_as :default

  def perform(now: Time.current)
    EmailCampaign.where(status: "scheduled").where(scheduled_for: ..now).order(:scheduled_for).find_each do |campaign|
      EmailCampaignSender.start!(campaign, now: now)
    rescue EmailCampaignSender::NotReady
      next
    end
    EmailCampaign.where(status: "sending").where(send_started_at: ..(now - 1.minute)).find_each do |campaign|
      rows = campaign.recipients
      # A job is working on it right now (a fresh claim): leave it be.
      next if rows.where(status: "sending", claimed_at: (now - EmailCampaignSender::STALE_CLAIM)..).exists?

      EmailCampaignSendJob.perform_later(campaign.id)
    end
    # A stopped campaign's claims whose job died before settling them.
    EmailCampaign.where(status: "stopped", stopped_at: (now - 1.day)..).find_each { |campaign| EmailCampaignSender.settle_stopped!(campaign, now) }
    # Webhook message ids are only needed while Resend might still retry them.
    ResendWebhookEvent.where(received_at: ...(now - ResendWebhookEvent::RETENTION)).in_batches(of: 1000).delete_all
  end
end
