# One text a member sent to our number, kept by the provider's message id so a webhook the provider
# retries is applied, and answered, only once (SmsInboundKeyword). Holds no number or body: the
# keyword it matched (stop, help, start or other) and the number's keyed digest.
class SmsInboundMessage < ApplicationRecord
  KEYWORDS = %w[stop help start other].freeze
  RETENTION = 30.days

  validates :provider, :provider_message_id, :received_at, presence: true
  validates :keyword, inclusion: { in: KEYWORDS }
end
