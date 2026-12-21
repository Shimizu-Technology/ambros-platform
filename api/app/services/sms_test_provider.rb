require "securerandom"

# The SMS provider for specs and local development (SMS_PROVIDER=test): records each text in
# memory instead of sending it. Refused in preview and production (SmsSignIn.provider), where a
# phone code goes to the sandbox inbox (preview) or a real provider (production).
class SmsTestProvider
  Sent = Data.define(:to, :body, :reference)

  class << self
    def outbox
      @outbox ||= []
    end

    # Set to a status word ("http_500") to make the next send fail with it, once.
    attr_accessor :fail_next

    def reset!
      @outbox = []
      @fail_next = nil
    end
  end

  def name = "test"

  def configured? = true

  def send_sms(to:, body:, reference:)
    if (status = self.class.fail_next)
      self.class.fail_next = nil
      return SmsProviderResult.failed(status)
    end

    self.class.outbox << Sent.new(to: to, body: body, reference: reference)
    SmsProviderResult.new(delivered: true, status: "sent", message_id: "test-#{SecureRandom.hex(8)}")
  end
end
