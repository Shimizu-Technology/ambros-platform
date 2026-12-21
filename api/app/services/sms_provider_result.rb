# What an SMS provider (ClicksendClient, SmsTestProvider) says about one send. status is a short
# word safe to store and log ("sent", "timeout", "http_401", ...); message_id is the provider's id.
SmsProviderResult = Data.define(:delivered, :status, :message_id) do
  def self.failed(status)
    new(delivered: false, status: status, message_id: nil)
  end
end
