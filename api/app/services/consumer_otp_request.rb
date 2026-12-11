# Sign-in code request. Never creates an account. Known and unknown numbers go through the same
# steps and the same per-number throttle, and get the same responses: 202 (code sent if the number
# has an account), 422 or 429. Only an existing account gets a challenge and a delivery job.
class ConsumerOtpRequest
  def self.call(params:, remote_ip:, now: nil)
    result = TurnstileVerifier.verify(token: params[:turnstile_token], remote_ip: remote_ip)
    raise ConsumerAuthError.new(:turnstile_failed, message: result.message) unless result.success

    phone = ConsumerPhone.normalize(params[:phone])
    raise ConsumerAuthError.new(:invalid_phone) if phone.nil?
    raise ConsumerAuthError.new(:sandbox_number_not_allowed) unless ConsumerOtpDelivery.phone_permitted?(phone)

    ConsumerOtpDelivery.ensure_configured!

    pending = ConsumerAuthLock.for_phone(phone, now: now) do |account, at|
      ConsumerPhoneGuard.for_phone!(phone).register_otp_request!(now: at)
      next nil if account.nil?
      # A paused account (slice M2) gets no code, and a plain refusal rather than being treated
      # as a signup. Returned, not raised, so the request still counts against the number.
      next :suspended if account.suspended?

      purpose = account.active? ? "sign_in" : "signup"
      ConsumerOtpIssuer.create_challenge!(account: account, phone_e164: phone, purpose: purpose,
                                          remote_ip: remote_ip, now: at)
    end
    raise ConsumerAuthError.new(:account_suspended) if pending == :suspended

    ConsumerOtpIssuer.dispatch(pending)
  end
end
