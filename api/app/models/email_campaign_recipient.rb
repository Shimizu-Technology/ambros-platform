# Slice N4: one member's copy of one campaign. The unique (campaign, member) key means a member is
# never sent the same campaign twice, however many send jobs run. Holds no address: the email is
# read from the member's account at send time.
#
#   queued   waiting for a batch
#   sending  claimed by a batch (claimed_at); a claim older than EmailCampaignSender::STALE_CLAIM
#            is picked up again and re-sent with the same Resend idempotency key
#   sent     the email service accepted it (sandboxed = it went to the test inbox)
#   skipped  not sent on purpose; skip_reason says why (SKIP_WORDS)
#   failed   the email service refused it, or it kept failing; error_code says why
class EmailCampaignRecipient < ApplicationRecord
  STATUSES = %w[queued sending sent skipped failed].freeze

  # Why a member was skipped, in words staff can read on the report.
  SKIP_WORDS = {
    "not_active" => "Account paused, closed or not finished",
    "not_age_verified" => "Not verified 21+",
    "no_contact" => "No email address",
    "not_opted_in" => "Said no to emails",
    "suppressed" => "Unsubscribed or blocked",
    "email_unverified" => "Email not confirmed",
    "outside_islands" => "Phone number isn't from one of our islands",
    "frequency_cap" => "Got another email from us too recently",
    "stopped" => "Campaign was stopped"
  }.freeze

  encrypts :link_token

  belongs_to :email_campaign
  belongs_to :consumer_account

  validates :status, inclusion: { in: STATUSES }
  validates :skip_reason, inclusion: { in: SKIP_WORDS.keys }, if: -> { status == "skipped" }

  # The unsubscribe token for this email, minted on the first try and kept so a retry sends the
  # same bytes (and Resend's idempotency key holds). Minted again only if the member's address
  # changed since (the old token names the old address).
  def link_token!
    current = ConsentEvent.contact_hmac("email", consumer_account.email)
    return nil if current.nil?
    return link_token if link_token.present? && MarketingUnsubscribe.resolve(link_token)&.contact_hmac == current

    token = MarketingUnsubscribe.token_for(consumer_account, "email")
    update!(link_token: token, link_token_digest: self.class.token_digest(token))
    token
  end

  def self.token_digest(token)
    Digest::SHA256.hexdigest(token.to_s)
  end
end
