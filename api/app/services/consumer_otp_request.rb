# Sign-in code request, by phone or email (ConsumerOtpContact). Never creates an account. Unknown,
# active and paused contacts go through the same steps and the same per-contact throttle, and get
# the same responses: 202, 422 or 429. Only an open, unpaused account gets a challenge and a
# delivery job. A paused one, or a signup still waiting for its code, gets nothing: no response may show that an account exists or is
# paused, so the member hears it from staff, or after a correct code (ConsumerOtpVerification).
class ConsumerOtpRequest
  def self.call(params:, remote_ip:, now: nil)
    result = TurnstileVerifier.verify(action: "signin", token: params[:turnstile_token], remote_ip: remote_ip)
    raise ConsumerAuthError.new(:turnstile_failed, message: result.message) unless result.success

    contact = ConsumerOtpContact.from_params(params)
    contact.ensure_permitted!
    contact.ensure_delivery_configured!

    pending = contact.lock(now: now) do |account, at, resolution|
      contact.ensure_not_opted_out!
      contact.guard!.register_otp_request!(now: at)
      # An address verified on several phone accounts signs in to none (ConsumerEmailSignIn): no
      # code, the same answer, and the address is told to use the phone.
      next ConsumerOtpIssuer.ambiguous_email(resolution, contact.value) if resolution&.ambiguous?
      # Only an active account gets a sign-in code. A paused one (slice M2), and a signup that
      # never entered its code, get nothing and the same answer as an unknown contact: a pending
      # signup is finished only through /signup, which takes the date of birth, statements,
      # email and boxes again from whoever is there, so nothing someone else typed into Join can
      # be activated by the real owner signing in (Neon r3 B-1).
      next nil unless account&.active?

      ConsumerOtpIssuer.create_challenge!(account: account, contact: contact, purpose: "sign_in",
                                          remote_ip: remote_ip, now: at)
    end
    ConsumerOtpIssuer.dispatch(pending)
  end
end
