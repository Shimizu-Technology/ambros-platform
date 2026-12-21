# Settings for texting sign-in codes and keyword replies (OTP_DELIVERY_MODE=sms).
#
# Real texting is OFF unless all of these hold, and phone sign-in answers 503
# (otp_delivery_unavailable) until then, exactly as before a provider existed; email sign-in is
# unaffected:
#   SMS_SIGN_IN_ENABLED   1 or true. Turn it on only once the sender registration is approved
#                         (docs/runbooks/sms-sender-registration.md).
#   SMS_PROVIDER          clicksend (the default) or test. test records texts in memory
#                         (SmsTestProvider) and is refused outside development and test.
#   CLICKSEND_USERNAME,   ClickSend API credentials (HTTP basic auth). Both required for
#   CLICKSEND_API_KEY     clicksend.
#   CLICKSEND_SENDER_ID   Optional: the registered number to send from, in E.164. Blank uses the
#                         account's dedicated number.
#   SMS_DAILY_SEND_CAP    Optional cost guard, default 300: no more than this many texts (codes and
#                         keyword replies) in any 24 hours. Past it, phone codes answer 503 and the
#                         member is pointed to email. A positive integer or blank; anything else
#                         fails closed (503).
#   SMS_KEYWORD_REPLIES_ENABLED  Optional, default on. 0 or false stops our HELP/STOP/START
#                         replies (when the provider's own keyword auto-replies are on instead).
module SmsSignIn
  PROVIDERS = %w[clicksend test].freeze
  DEFAULT_DAILY_CAP = 300
  TEST_PROVIDER_MODES = %w[development test].freeze

  module_function

  def enabled?(env: ENV)
    truthy?(env["SMS_SIGN_IN_ENABLED"])
  end

  def provider_name(env: ENV)
    env["SMS_PROVIDER"].to_s.strip.downcase.presence || "clicksend"
  end

  # The provider to text with, or nil when texting is off, unknown or unconfigured.
  def provider(env: ENV)
    return nil unless enabled?(env: env)

    case provider_name(env: env)
    when "clicksend"
      client = ClicksendClient.new(env: env)
      client if client.configured?
    when "test"
      SmsTestProvider.new if TEST_PROVIDER_MODES.include?(PlatformMode.current(env: env))
    end
  end

  def daily_cap(env: ENV)
    raw = env["SMS_DAILY_SEND_CAP"].to_s.strip
    return DEFAULT_DAILY_CAP if raw.empty?

    value = Integer(raw, 10, exception: false)
    raise ConsumerOtpDelivery::ConfigurationError, "SMS_DAILY_SEND_CAP must be a positive integer" unless value&.positive?

    value
  end

  def cap_reached?(env: ENV, now: Time.current)
    SmsDelivery.in_last_day(now).count >= daily_cap(env: env)
  end

  # Raises ConsumerOtpDelivery::Error unless a text could be sent now.
  def ensure_ready!(env: ENV, now: Time.current)
    raise ConsumerOtpDelivery::DeliveryUnavailable, "SMS sending is off or unconfigured" if provider(env: env).nil?
    raise ConsumerOtpDelivery::DeliveryUnavailable, "SMS daily cap reached" if cap_reached?(env: env, now: now)
  end

  def keyword_replies_enabled?(env: ENV)
    raw = env["SMS_KEYWORD_REPLIES_ENABLED"].to_s.strip
    raw.empty? || truthy?(raw)
  end

  def truthy?(value)
    %w[1 true yes on].include?(value.to_s.strip.downcase)
  end
end
