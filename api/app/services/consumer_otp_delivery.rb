# Sends consumer OTP codes. Two modes, set by OTP_DELIVERY_MODE:
#
# - sandbox (preview, dev, test): only numbers listed in SANDBOX_OTP_ALLOWLIST are accepted, and only
#   when they sit in the reserved fictional 555-01xx demo range. The code goes to the Resend sandbox
#   inbox (EMAIL_SANDBOX_TO, @shimizu-technology.com only) and may be shown inline in the preview banner.
# - sms (production): handed to sms_adapter. No SMS provider is wired yet, so ensure_configured! fails
#   closed (503) until one is. The code is never returned in an API response in this mode.
#
# Requests call ensure_configured! before writing anything; the send itself runs after commit in
# ConsumerOtpDeliveryJob, so no request waits on (or holds a lock during) an external call.
class ConsumerOtpDelivery
  class Error < StandardError; end
  class DeliveryUnavailable < Error; end
  class ConfigurationError < Error; end

  MODES = %w[sandbox sms].freeze
  DEFAULT_FROM_EMAIL = "noreply@shimizu-technology.com".freeze
  OPEN_TIMEOUT = 3
  READ_TIMEOUT = 5

  class << self
    # Test seams. sandbox_sender receives the email envelope; sms_adapter receives (phone_e164:, code:).
    attr_accessor :sandbox_sender, :sms_adapter

    def mode(env: ENV)
      configured = env["OTP_DELIVERY_MODE"].to_s.strip
      return configured if MODES.include?(configured)
      raise ConfigurationError, "OTP_DELIVERY_MODE must be sandbox or sms" if configured.present? || Rails.env.production?

      "sandbox"
    end

    def sandbox?(env: ENV)
      mode(env: env) == "sandbox"
    end

    # The inline preview code is allowed only in sandbox mode outside production.
    def inline_code_allowed?(env: ENV)
      sandbox?(env: env) && PlatformMode.current(env: env) != "production"
    end

    def sandbox_allowlist(env: ENV)
      env["SANDBOX_OTP_ALLOWLIST"].to_s.split(/[\s,]+/).filter_map do |entry|
        normalized = ConsumerPhone.normalize(entry)
        normalized if normalized && ConsumerPhone.reserved_demo_number?(normalized)
      end.uniq
    end

    # Fails closed: an empty or unset allowlist accepts nothing in sandbox mode.
    def phone_permitted?(phone_e164, env: ENV)
      return true unless sandbox?(env: env)

      sandbox_allowlist(env: env).include?(phone_e164)
    end

    # Raises ConsumerAuthError(:otp_delivery_unavailable) unless a send could succeed. Called before
    # any row is written, so a misconfigured environment writes nothing.
    def ensure_configured!(env: ENV)
      case mode(env: env)
      when "sandbox"
        raise ConfigurationError, "Sandbox OTP delivery is refused in production" if PlatformMode.current(env: env) == "production"

        InquiryNotificationService.resolve_sandbox_email(env: env)
      when "sms"
        raise DeliveryUnavailable, "No SMS provider is configured" unless sms_adapter.respond_to?(:call)
      end
    rescue Error, InquiryNotificationService::ConfigurationError
      raise ConsumerAuthError.new(:otp_delivery_unavailable)
    end

    # Returns { delivered:, status: }. Raises Error when the send cannot be attempted.
    def deliver(phone_e164:, code:, purpose:, env: ENV)
      case mode(env: env)
      when "sandbox" then deliver_sandbox(phone_e164: phone_e164, code: code, purpose: purpose, env: env)
      when "sms" then deliver_sms(phone_e164: phone_e164, code: code)
      end
    end

    private

    def deliver_sandbox(phone_e164:, code:, purpose:, env:)
      raise ConfigurationError, "Sandbox OTP delivery is refused in production" if PlatformMode.current(env: env) == "production"
      raise DeliveryUnavailable, "Number is not on the sandbox allowlist" unless phone_permitted?(phone_e164, env: env)

      envelope = {
        from: env["RESEND_FROM_EMAIL"].to_s.strip.presence || DEFAULT_FROM_EMAIL,
        to: [ InquiryNotificationService.resolve_sandbox_email(env: env) ],
        subject: "[PREVIEW SANDBOX] Current Guam Rewards code",
        text: [
          "PREVIEW SANDBOX: no SMS was sent.",
          "",
          "Current Guam Rewards #{purpose == 'signup' ? 'signup' : 'sign-in'} code for the demo number ending #{ConsumerPhone.last_four(phone_e164)}:",
          code,
          "",
          "The code expires in #{ConsumerOtpChallenge::TTL.in_minutes.to_i} minutes."
        ].join("\n")
      }

      return sandbox_sender.call(envelope) if sandbox_sender.respond_to?(:call)

      api_key = env["RESEND_API_KEY"].to_s.strip
      if api_key.empty?
        Rails.logger.info("[ConsumerOtpDelivery] Sandbox email skipped (RESEND_API_KEY unset)")
        return { delivered: false, status: "skipped_unconfigured" }
      end

      response = ResendEmailClient.post(envelope: envelope, api_key: api_key,
                                        open_timeout: OPEN_TIMEOUT, read_timeout: READ_TIMEOUT)
      Rails.logger.warn("[ConsumerOtpDelivery] Sandbox OTP email not delivered: #{response.status}") unless response.delivered
      { delivered: response.delivered, status: response.status }
    end

    def deliver_sms(phone_e164:, code:)
      raise DeliveryUnavailable, "No SMS provider is configured" unless sms_adapter.respond_to?(:call)

      sms_adapter.call(phone_e164: phone_e164, code: code)
    end
  end
end
