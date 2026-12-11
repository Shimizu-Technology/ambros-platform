# The single server path for Current Guam Rewards signup.
#
# SAFETY INVARIANT: under-21 signup creates nothing and sends nothing. The 21+ check
# (ConsumerAgePolicy, Pacific/Guam calendar date) is the first statement of #call. It runs before
# Turnstile, before any database read or write, and before any OTP is generated or sent. A failed
# check raises ConsumerAuthError (422) without logging the submitted date.
#
# The date of birth is never stored: it is checked in memory here and then discarded. Accounts keep
# only age_verified_at and age_verification_method ("self_attested_dob").
class ConsumerSignup
  BOOLEAN = ActiveModel::Type::Boolean.new

  Outcome = Data.define(:issued)

  def self.call(...)
    new(...).call
  end

  # `now` pins the clock (specs); otherwise the age check uses the arrival time and the locked
  # section reads its own time after the lock is held.
  def initialize(params:, remote_ip:, now: nil)
    @params = params
    @remote_ip = remote_ip
    @pinned_now = now
    @now = now || Time.current
  end

  def call
    age = ConsumerAgePolicy.evaluate(params[:birth_date], now: now)
    raise ConsumerAuthError.new(age.code) unless age.ok?

    verify_turnstile!
    phone = ConsumerPhone.normalize(params[:phone])
    raise ConsumerAuthError.new(:invalid_phone) if phone.nil?
    raise ConsumerAuthError.new(:sandbox_number_not_allowed) unless ConsumerOtpDelivery.phone_permitted?(phone)
    unless BOOLEAN.cast(params[:exclusion_attested]) == true && BOOLEAN.cast(params[:guam_residency_attested]) == true
      raise ConsumerAuthError.new(:attestation_required)
    end

    email = normalized_email
    sms_opt_in = BOOLEAN.cast(params[:sms_marketing_opt_in]) == true
    email_opt_in = BOOLEAN.cast(params[:email_marketing_opt_in]) == true
    raise ConsumerAuthError.new(:email_required) if email_opt_in && email.nil?

    # Slice N2: a ticked box must come with the version of the words the form showed. The consent
    # events themselves are written once the number is verified (ConsentRecorder.record_signup!).
    sms_version = consent_version!("sms_signup", :sms_consent_text_version) if sms_opt_in
    email_version = consent_version!("email", :email_consent_text_version) if email_opt_in

    ConsumerOtpDelivery.ensure_configured!

    # `at` is read after the lock is held (the age check above already used the arrival time).
    pending = ConsumerAuthLock.for_phone(phone, now: pinned_now) do |account, at|
      # Counted under the lock, so simultaneous requests cannot exceed the per-number limit.
      ConsumerPhoneGuard.for_phone!(phone).register_otp_request!(now: at)
      purpose = "signup"
      # A paused account (slice M2) can't sign up again over itself: that would reset it to
      # pending and let the code reactivate it. Returned, not raised, so the request still counts.
      next :suspended if account&.suspended?

      if account&.active?
        # Existing member: send a sign-in code and change nothing, so the response does not reveal
        # whether the number is already registered.
        purpose = "sign_in"
      else
        account ||= ConsumerAccount.new(phone_e164: phone)
        account.assign_attributes(
          status: "pending_verification",
          email: email,
          age_verified_at: at,
          age_verification_method: "self_attested_dob",
          exclusion_attested_at: at,
          residency_attested_at: at,
          sms_marketing_opt_in: sms_opt_in,
          sms_consent_at: sms_opt_in ? at : nil,
          sms_consent_version: sms_version,
          email_marketing_opt_in: email_opt_in,
          email_consent_at: email_opt_in ? at : nil,
          email_consent_version: email_version,
          email_verified_at: nil
        )
        account.save!
      end

      ConsumerOtpIssuer.create_challenge!(account: account, phone_e164: phone, purpose: purpose,
                                          remote_ip: remote_ip, now: at)
    end
    raise ConsumerAuthError.new(:account_suspended) if pending == :suspended

    Outcome.new(issued: ConsumerOtpIssuer.dispatch(pending))
  rescue ActiveRecord::RecordNotUnique
    # The advisory lock serializes signups per number, so this should not happen; if it does, the
    # caller gets a clean retryable 409, never a 500.
    raise ConsumerAuthError.new(:signup_conflict)
  rescue ActiveRecord::RecordInvalid => e
    raise unless e.record.is_a?(ConsumerAccount) && e.record.errors.of_kind?(:phone_e164, :taken)

    raise ConsumerAuthError.new(:signup_conflict)
  end

  private

  attr_reader :params, :remote_ip, :now, :pinned_now

  def verify_turnstile!
    result = TurnstileVerifier.verify(token: params[:turnstile_token], remote_ip: remote_ip)
    return if result.success

    raise ConsumerAuthError.new(:turnstile_failed, message: result.message)
  end

  def consent_version!(key, param)
    version = params[param]
    ConsentWording.text!(key, version)
    version
  end

  def normalized_email
    raw = params[:email]
    return nil if raw.blank?
    raise ConsumerAuthError.new(:invalid_email) unless raw.is_a?(String)

    email = raw.strip.downcase
    raise ConsumerAuthError.new(:invalid_email) unless email.length <= 254 && ConsumerAccount::EMAIL_FORMAT.match?(email)

    email
  end
end
