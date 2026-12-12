# Tells an address that it can't be used to sign in because it is verified on more than one Rewards
# account (ConsumerEmailSignIn), so the member uses their phone instead. Queued in place of a code,
# so the API answers the request exactly as it would any other.
#
# The arguments are one of those accounts' id and the address digest, never the address: the job
# reads the address from the account and sends nothing if it no longer matches. Never retried,
# like the code job.
class ConsumerEmailNoticeJob < ApplicationJob
  queue_as :default
  discard_on StandardError

  def perform(account_id, email_digest)
    email = ConsumerAccount.open_accounts.find_by(id: account_id)&.email
    return if email.blank? || ConsumerEmail.digest(email) != email_digest

    ConsumerOtpDelivery.deliver_email_notice(email: email)
  rescue StandardError => e
    Rails.logger.warn("[ConsumerEmailNoticeJob] Notice not sent: #{e.class}")
  end
end
