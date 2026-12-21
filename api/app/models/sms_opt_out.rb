# A number that texted STOP (or a synonym) and hasn't texted START since. While it is here we send it
# no text at all, sign-in codes included: toll-free and carrier STOP handling blocks every text from
# our number anyway, so a code would never arrive. Asking for a code by phone answers
# `sms_opted_out` and points the member to email sign-in or START (ConsumerOtpContact).
#
# START removes the row, which turns sign-in codes back on only. Marketing texts stay off until the
# member opts in again in the app (consent_events; SmsInboundKeyword).
#
# Holds the number's keyed digest (ConsumerPhone.digest), never the number. Not pruned: it is the
# record that the number asked us to stop.
class SmsOptOut < ApplicationRecord
  validates :phone_digest, :opted_out_at, presence: true

  def self.opted_out?(phone_e164)
    phone_e164.present? && exists?(phone_digest: ConsumerPhone.digest(phone_e164))
  end

  def self.record!(phone_e164, keyword:, at:)
    upsert({ phone_digest: ConsumerPhone.digest(phone_e164), inbound_keyword: keyword, opted_out_at: at,
             created_at: at, updated_at: at },
           unique_by: :phone_digest, update_only: %i[inbound_keyword opted_out_at])
  end

  # Returns true when the number was opted out.
  def self.clear!(phone_e164)
    where(phone_digest: ConsumerPhone.digest(phone_e164)).delete_all.positive?
  end
end
