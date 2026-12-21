# Sends consumer OTP codes.
#
# Phone codes have two modes, set by OTP_DELIVERY_MODE:
# - sandbox (preview, dev, test): only numbers listed in SANDBOX_OTP_ALLOWLIST are accepted, and only
#   when they sit in the reserved fictional 555-01xx demo range. The code goes to the Resend sandbox
#   inbox (EMAIL_SANDBOX_TO, @shimizu-technology.com only). Only a local, unenforced API (dev and
#   specs) also returns it inline; the member app shows it only in `vite dev` with
#   VITE_SHOW_SANDBOX_OTP=true.
# - sms (production): texted through SmsSender and the provider SmsSignIn picks (ClickSend). Real
#   texting stays off until SMS_SIGN_IN_ENABLED is on and the provider is configured; until then,
#   and while the SMS_DAILY_SEND_CAP is reached, ensure_configured! fails closed (503) and the member
#   is pointed to email sign-in. The code is never returned in an API response in this mode.
#   A number that texted STOP gets no texts, codes included, until it texts START (SmsOptOut,
#   SmsInboundKeyword): its code requests answer sms_opted_out.
#
# Email codes go to the member's address through Resend, from MEMBER_EMAIL_FROM, and are never
# returned in an API response. They follow EMAIL_DELIVERY_MODE: while email is sandboxed (preview,
# dev, test; InquiryNotificationService.preview_sandbox_mode?) only the addresses in
# MEMBER_EMAIL_SIGNIN_ALLOWLIST are accepted, and an empty list accepts none; live, any address.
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
    # Test seams. sandbox_sender receives the sandbox phone-code envelope; email_sender the email-code
    # envelope; sms_adapter receives (phone_e164:, code:) and, when set, replaces SmsSender (and its
    # flag, cap and once-only row) entirely.
    attr_accessor :sandbox_sender, :email_sender, :sms_adapter

    def mode(env: ENV)
      configured = env["OTP_DELIVERY_MODE"].to_s.strip
      return configured if MODES.include?(configured)
      raise ConfigurationError, "OTP_DELIVERY_MODE must be sandbox or sms" if configured.present? || Rails.env.production?

      "sandbox"
    end

    def sandbox?(env: ENV)
      mode(env: env) == "sandbox"
    end

    # The inline code is for local development and specs only: never from a deployed API
    # (preview included), where the member reads it from the sandbox inbox.
    def inline_code_allowed?(env: ENV)
      sandbox?(env: env) && PlatformMode.current(env: env) != "production" && !PlatformMode.enforced?(env: env)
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
        SmsSignIn.ensure_ready!(env: env) unless sms_adapter.respond_to?(:call)
      end
    rescue Error, InquiryNotificationService::ConfigurationError
      raise ConsumerAuthError.new(:otp_delivery_unavailable)
    end

    def email_sandboxed?(env: ENV)
      InquiryNotificationService.preview_sandbox_mode?(env: env)
    end

    def email_allowlist(env: ENV)
      env["MEMBER_EMAIL_SIGNIN_ALLOWLIST"].to_s.split(/[\s,]+/).filter_map { |entry| ConsumerEmail.normalize(entry) }.uniq
    end

    # Fails closed: while email is sandboxed, an empty or unset allowlist accepts nothing.
    def email_permitted?(email, env: ENV)
      return true unless email_sandboxed?(env: env)

      email_allowlist(env: env).include?(email)
    end

    # Raises ConsumerAuthError(:otp_delivery_unavailable) unless an email code could be sent.
    def ensure_email_configured!(env: ENV)
      return if email_sender.respond_to?(:call)
      return if env["RESEND_API_KEY"].to_s.strip.present?

      raise ConsumerAuthError.new(:otp_delivery_unavailable)
    end

    # Returns { delivered:, status: }. Raises Error when the send cannot be attempted.
    def deliver_email(email:, code:, purpose:, env: ENV)
      envelope = {
        from: MemberEmail.from_address(env: env),
        to: [ email ],
        subject: "#{code} is your Current Guam code",
        # Informational only (legal-compliance LC-12): the code, how long it lasts, and nothing else.
        text: [
          "Your Current Guam Rewards #{purpose == 'signup' ? 'signup' : 'sign-in'} code is #{code}.",
          "",
          "It expires in #{ConsumerOtpChallenge::TTL.in_minutes.to_i} minutes. Don’t share it with anyone.",
          "If you didn’t ask for this code, you can ignore this email."
        ].join("\n")
      }
      send_member_email(envelope, env: env)
    end

    # ConsumerEmailNoticeJob: the address is verified on more than one account, so it can't sign in.
    def deliver_email_notice(email:, env: ENV)
      send_member_email({
        from: MemberEmail.from_address(env: env),
        to: [ email ],
        subject: "Signing in to Current Guam",
        text: [
          "Someone asked to sign in to Current Guam Rewards with this email.",
          "",
          "This email is on more than one Rewards account, so we can’t tell which one to open.",
          "Sign in with your mobile number instead, or contact Current Guam at #{MemberSupportContact.reach} to sort it out.",
          "",
          "If you didn’t ask, you can ignore this email."
        ].join("\n")
      }, env: env)
    end

    # Both member emails: the sandbox allowlist, then the test seam or Resend.
    def send_member_email(envelope, env:)
      raise DeliveryUnavailable, "Address is not on the sign-in allowlist" unless email_permitted?(envelope[:to].first, env: env)
      return email_sender.call(envelope) if email_sender.respond_to?(:call)

      api_key = env["RESEND_API_KEY"].to_s.strip
      raise DeliveryUnavailable, "RESEND_API_KEY is unset" if api_key.empty?

      response = ResendEmailClient.post(envelope: envelope, api_key: api_key,
                                        open_timeout: OPEN_TIMEOUT, read_timeout: READ_TIMEOUT)
      Rails.logger.warn("[ConsumerOtpDelivery] Member email not delivered: #{response.status}") unless response.delivered
      { delivered: response.delivered, status: response.status }
    end

    # Returns { delivered:, status: }. Raises Error when the send cannot be attempted.
    # challenge_id makes the text once-only (SmsSender's "otp:<id>" key).
    def deliver(phone_e164:, code:, purpose:, challenge_id: nil, env: ENV)
      case mode(env: env)
      when "sandbox" then deliver_sandbox(phone_e164: phone_e164, code: code, purpose: purpose, env: env)
      when "sms" then deliver_sms(phone_e164: phone_e164, code: code, purpose: purpose, challenge_id: challenge_id, env: env)
      end
    end

    # The text itself: plain GSM characters (straight apostrophe) so it stays one 160-character
    # segment. The code, how long it lasts, and nothing else.
    def sms_body(code:, purpose:)
      "Your Current Guam Rewards #{purpose == 'signup' ? 'signup' : 'sign-in'} code is #{code}. " \
        "It expires in #{ConsumerOtpChallenge::TTL.in_minutes.to_i} minutes. Don't share it."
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

    def deliver_sms(phone_e164:, code:, purpose:, challenge_id:, env:)
      return sms_adapter.call(phone_e164: phone_e164, code: code) if sms_adapter.respond_to?(:call)
      raise ArgumentError, "challenge_id is required to text a code" if challenge_id.nil?

      SmsSender.deliver(purpose: "otp", idempotency_key: "otp:#{challenge_id}", phone_e164: phone_e164,
                        body: sms_body(code: code, purpose: purpose), challenge_id: challenge_id, env: env)
    end
  end
end
