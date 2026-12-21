# A refusal on the consumer Rewards lane, rendered as { error, code, message } with its HTTP status.
# Messages never echo the submitted phone, birth date, email or code. `%{contact}` in a message
# becomes "Contact Current Guam at <the member support contact>" (MemberSupportContact).
class ConsumerAuthError < StandardError
  REFUSALS = {
    invalid_birth_date: [ :unprocessable_content, "validation_failed",
                          "Enter a real date of birth as YYYY-MM-DD." ],
    under_21: [ :unprocessable_content, "age_requirement_not_met",
                "You must be 21 or older to join Current Guam Rewards." ],
    invalid_phone: [ :unprocessable_content, "validation_failed",
                     "Enter a valid mobile number." ],
    sandbox_number_not_allowed: [ :unprocessable_content, "sandbox_number_not_allowed",
                                  "Preview mode only accepts reserved demo numbers." ],
    # SMS sign-in: the number is outside OTP_PHONE_COUNTRY_CODES (default +1, Guam included).
    phone_country_not_supported: [ :unprocessable_content, "phone_country_not_supported",
                                   "We can only text codes to US and Guam mobile numbers. Use your email instead." ],
    # The number texted STOP (SmsOptOut), so no text can reach it: no sign-in code, and no turning
    # offers by text back on in the app, until it texts START.
    sms_opted_out: [ :unprocessable_content, "sms_opted_out",
                     "This number replied STOP to our texts, so we can’t text it. Text START to our number first, " \
                     "or use your email instead." ],
    attestation_required: [ :unprocessable_content, "validation_failed",
                            "Confirm the eligibility and Guam residency statements to join." ],
    invalid_email: [ :unprocessable_content, "validation_failed",
                     "Enter a valid email address or leave it blank." ],
    # Email sign-in: the address is the sign-in, so it can't be left blank.
    invalid_sign_in_email: [ :unprocessable_content, "invalid_sign_in_email",
                             "Enter a valid email address." ],
    sandbox_email_not_allowed: [ :unprocessable_content, "sandbox_email_not_allowed",
                                 "This preview only sends codes to approved email addresses." ],
    phone_required: [ :unprocessable_content, "phone_required",
                      "Texts need a mobile number. Join with your number to get them." ],
    email_is_sign_in: [ :unprocessable_content, "email_is_sign_in",
                        "You sign in with this email, so it can’t be changed or removed here. %{contact} to change it." ],
    # Slice N2: marketing consent needs the wording the member saw, and an address for email.
    consent_text_outdated: [ :unprocessable_content, "consent_text_outdated",
                             "This page is out of date. Refresh it and try again." ],
    email_required: [ :unprocessable_content, "email_required",
                      "Add your email address to get Current Guam emails." ],
    turnstile_failed: [ :unprocessable_content, "turnstile_failed",
                        "Human verification failed. Please retry." ],
    otp_rate_limited: [ :too_many_requests, "rate_limited",
                        "Too many codes requested. Please wait a few minutes and try again." ],
    otp_locked: [ :too_many_requests, "otp_locked",
                  "Too many incorrect codes. Please wait 15 minutes and request a new code." ],
    otp_invalid: [ :unprocessable_content, "otp_invalid",
                   "That code is incorrect or has expired. Request a new code." ],
    signup_conflict: [ :conflict, "signup_conflict",
                       "We could not finish signing you up. Please try again." ],
    otp_delivery_unavailable: [ :service_unavailable, "otp_delivery_unavailable",
                                "We could not send a code right now. Please try again later." ],
    missing_consumer_token: [ :unauthorized, "unauthorized",
                              "Sign in to Current Guam Rewards to continue." ],
    invalid_consumer_token: [ :unauthorized, "unauthorized",
                              "Your Rewards session is invalid or has expired. Sign in again." ],
    invalid_refresh_token: [ :unauthorized, "unauthorized",
                             "Your Rewards session has ended. Sign in again." ],
    # Two tabs refreshed at once (ConsumerTokens::REUSE_GRACE): the app retries once.
    refresh_in_progress: [ :conflict, "refresh_in_progress",
                           "Your Rewards session is being renewed. Try again." ],
    # The refresh cookie only works for requests from the Current Guam app (CSRF).
    origin_not_allowed: [ :forbidden, "forbidden",
                          "This request must come from the Current Guam app." ],
    # Slice M2: staff paused this account. Same words wherever the member meets it.
    account_suspended: [ :forbidden, "account_suspended",
                         "This account is paused. %{contact}." ]
  }.freeze

  attr_reader :status, :error, :code

  def initialize(code, message: nil)
    @code = code.to_s
    @status, @error, default_message = REFUSALS.fetch(code.to_sym)
    super(message || MemberSupportContact.fill(default_message))
  end

  def as_json(*)
    { error: error, code: code, message: message }
  end
end
