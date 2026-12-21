# Where a sign-in code goes: a phone number or an email address. Signup, the code request and the
# code check read the contact from the same params and then follow the same steps for either
# channel: the delivery check, the lock, the per-contact guard and the account lookup.
#
# A request names `phone` or `email`. When both are present the phone wins (a phone Join form
# may carry an optional email, which is then a contact address, not the sign-in channel).
class ConsumerOtpContact
  attr_reader :channel, :value

  # Raises :invalid_phone / :invalid_sign_in_email. `required_error` is raised when neither is given.
  def self.from_params(params, required_error: :invalid_phone)
    if params[:phone].present?
      phone = ConsumerPhone.normalize(params[:phone])
      raise ConsumerAuthError.new(:invalid_phone) if phone.nil?

      new("phone", phone)
    elsif params[:email].present?
      email = ConsumerEmail.normalize(params[:email])
      raise ConsumerAuthError.new(:invalid_sign_in_email) if email.nil?

      new("email", email)
    else
      raise ConsumerAuthError.new(required_error)
    end
  end

  # Like from_params, but nil instead of raising (the code check answers every bad input alike).
  def self.parse(params)
    from_params(params)
  rescue ConsumerAuthError
    nil
  end

  def initialize(channel, value)
    @channel = channel
    @value = value
  end

  def email? = channel == "email"
  def phone? = channel == "phone"

  # Sandbox refuses contacts outside its allowlist, every mode refuses a phone outside the served
  # countries, and texting refuses a number that texted STOP, before anything is written.
  def ensure_permitted!
    if email?
      raise ConsumerAuthError.new(:sandbox_email_not_allowed) unless ConsumerOtpDelivery.email_permitted?(value)
    else
      raise ConsumerAuthError.new(:sandbox_number_not_allowed) unless ConsumerOtpDelivery.phone_permitted?(value)
      # While texting is off (or over the daily cap) every phone code answers the same 503 as before
      # SMS existed, whatever the number: so the country and STOP checks come after it.
      ensure_delivery_configured! if ConsumerOtpDelivery.mode == "sms"
      # Codes are texted only to the countries we serve (ConsumerPhone.country_allowed?).
      raise ConsumerAuthError.new(:phone_country_not_supported) unless ConsumerPhone.country_allowed?(value)
      ensure_not_opted_out!
    end
  end

  # The number texted STOP: no text reaches it until it texts START (SmsOptOut). Checked again inside
  # #lock, before the request is counted, so a STOP that lands meanwhile still wins.
  def ensure_not_opted_out!
    return unless phone? && ConsumerOtpDelivery.mode == "sms"

    raise ConsumerAuthError.new(:sms_opted_out) if SmsOptOut.opted_out?(value)
  end

  def ensure_delivery_configured!
    email? ? ConsumerOtpDelivery.ensure_email_configured! : ConsumerOtpDelivery.ensure_configured!
  end

  # Yields the open account this contact signs in to (locked) or nil, the time, and for an email
  # the ConsumerEmailSignIn::Resolution (nil for a phone).
  def lock(now: nil, &)
    email? ? ConsumerAuthLock.for_email(value, now: now, &) : ConsumerAuthLock.for_phone(value, now: now, &)
  end

  # Call inside #lock.
  def guard!
    email? ? ConsumerEmailGuard.for_email!(value) : ConsumerPhoneGuard.for_phone!(value)
  end

  def challenge_attributes
    if email?
      { channel: "email", phone_e164: nil, email_digest: ConsumerEmail.digest(value), delivery_mode: "email" }
    else
      { channel: "phone", phone_e164: value, email_digest: nil, delivery_mode: ConsumerOtpDelivery.mode }
    end
  end
end
