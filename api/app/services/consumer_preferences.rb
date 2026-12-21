# Slice N2: the member's own contact preferences (PATCH /api/v1/rewards/me; legal-compliance LC-22).
#
# Any of these, in one request, under the member's lock:
#   email                     a new address (or "" to remove it). Saved unconfirmed (email_verified_at
#                             cleared), and a "Confirm your email" link goes to it (slice N3). A
#                             member with no phone signs in with their address, so theirs can't be
#                             changed or removed here (email_is_sign_in).
#   email_marketing_opt_in    true needs email_consent_text_version and an address on file.
#   sms_marketing_opt_in      true needs sms_consent_text_version: the app showed the full §6.4 words
#                             with the masked number and the member tapped "Yes, text me". And a
#                             number: an email-only member gets phone_required, and a number that
#                             texted STOP (and not START since) gets sms_opted_out.
# Turning either off needs nothing and takes effect at once, and is applied before anything else in
# the request. Moving to a new address while emails stay on opts the old address out and the new
# one in (so the request needs the email words too); removing the address turns emails off.
#
# Each change goes through ConsentRecorder, so a double submit writes one event. A new address, or
# emails turned on with an unconfirmed one, queues the confirm link (EmailConfirmation, rate-limited).
module ConsumerPreferences
  BOOLEAN = ActiveModel::Type::Boolean.new

  # confirmation_queued: whether this request queued a "Confirm your email" link (the app says so
  # only when it did).
  Outcome = Data.define(:account, :confirmation_queued)

  module_function

  def update!(account:, params:, now: nil)
    apply!(account: account, params: params, now: now).account
  end

  def apply!(account:, params:, now: nil)
    ConsumerAuthLock.for_account(account, now: now) do |locked, at|
      raise ConsumerAuthError.new(:invalid_consumer_token) unless locked&.active?

      email_before = locked.email
      emails_on_before = locked.email_marketing_opt_in
      # An explicit "emails off" goes first, so a new address in the same request is never opted in.
      email_off = params.key?(:email_marketing_opt_in) && BOOLEAN.cast(params[:email_marketing_opt_in]) != true
      apply_channel!(locked, "email", params, at) if email_off
      apply_email!(locked, params, at)
      apply_channel!(locked, "email", params, at) unless email_off
      apply_channel!(locked, "sms", params, at)
      address_changed = locked.email != email_before
      queued = (address_changed || (locked.email_marketing_opt_in && !emails_on_before)) &&
               EmailConfirmation.queue_automatic(locked, at, address_changed: address_changed)
      Outcome.new(account: locked, confirmation_queued: queued == true)
    end
  end

  def apply_email!(account, params, at)
    return unless params.key?(:email)

    email = normalized_email(params[:email])
    return if email == account.email
    # An email-only member signs in with this address: losing it would lock them out.
    raise ConsumerAuthError.new(:email_is_sign_in) if account.email_only?

    old = account.email
    emails_on = account.email_marketing_opt_in
    ConsentRecorder.opt_out!(account: account, channel: "email", source: "preferences", at: at) if old && emails_on
    account.update!(email: email, email_verified_at: nil)
    return unless email && emails_on

    # Emails stay on for the new address only with the words the member was shown for it.
    ConsentRecorder.opt_in!(account: account, channel: "email", source: "preferences",
                            version: params[:email_consent_text_version],
                            text: ConsentWording.text!("email", params[:email_consent_text_version]), at: at)
  end

  def apply_channel!(account, channel, params, at)
    key = :"#{channel}_marketing_opt_in"
    return unless params.key?(key)

    on = BOOLEAN.cast(params[key]) == true
    if on
      opt_in!(account, channel, params, at)
    elsif account[key]
      # The flag is only ever on with a contact on file (removing the email turns emails off).
      ConsentRecorder.opt_out!(account: account, channel: channel, source: "preferences", at: at)
    end
  end

  def opt_in!(account, channel, params, at)
    version = params[:"#{channel}_consent_text_version"]
    if channel == "email"
      raise ConsumerAuthError.new(:email_required) if account.email.blank?

      text = ConsentWording.text!("email", version)
    else
      raise ConsumerAuthError.new(:phone_required) if account.phone_e164.blank?
      # The number texted STOP: texts come back only after it texts START (SmsOptOut).
      raise ConsumerAuthError.new(:sms_opted_out) if SmsOptOut.opted_out?(account.phone_e164)

      text = ConsentWording.text!("sms_app", version, phone_masked: account.masked_phone)
    end
    ConsentRecorder.opt_in!(account: account, channel: channel, source: "preferences", version: version,
                            text: text, at: at)
  end

  def normalized_email(raw)
    return nil if raw.nil? || (raw.is_a?(String) && raw.strip.empty?)

    ConsumerEmail.normalize(raw) || raise(ConsumerAuthError.new(:invalid_email))
  end
end
