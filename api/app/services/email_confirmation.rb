# Slice N3: proving a member's email address is theirs, so MarketingEligibility can let marketing
# email go to it (it refuses an unconfirmed address with :email_unverified).
#
# The member gets an email with a link that holds a token encrypted and authenticated (AES-256-GCM,
# like the unsubscribe links) under its own subkey of MARKETING_CONSENT_KEY. It names the account
# and the HMAC of the exact address it went to, and expires TOKEN_TTL after the email was queued.
# It can't be forged, edited or read, can't be used after it expires, and can't confirm a different
# address: change the email and the old link stops working (ConsumerPreferences also clears
# email_verified_at). The delivery keeps the token it minted (NotificationDelivery#link_token!), so
# every retry of one email sends the same link.
#
# Sent when a member adds or changes their email, when they turn emails on with an unconfirmed
# address, after signup with an email, and when they tap "Send the link again" (request!). At most
# one per RESEND_GAP and DAILY_LIMIT a day per member; a new address skips the gap (a typo fixed
# within the minute still gets its link) but not the daily limit. Callers learn whether a link was
# queued, so the app never says "we sent a link" when it didn't.
#
#   GET  /api/v1/public/email_confirmation/:token  a page with one "Confirm" button (a mail scanner
#                                                  opening the link changes nothing)
#   POST /api/v1/public/email_confirmation/:token  sets email_verified_at (active members only). A
#                                                  confirmed address may also sign in
#                                                  (ConsumerEmailSignIn).
module EmailConfirmation
  PURPOSE = "email_confirmation".freeze
  TOKEN_TTL = 48.hours
  RESEND_GAP = 1.minute
  DAILY_LIMIT = 5
  SUBJECT = "Confirm your email for Current Guam Rewards".freeze
  PATH = %r{\A/api/v1/public/email_confirmation/([^/]+)/?\z}

  Target = Data.define(:account, :contact_hmac, :expires_at)

  module_function

  # A new token for an email queued at `issued_at`, to the account's current address.
  def token_for(account, issued_at:)
    hmac = ConsentEvent.contact_hmac("email", account.email)
    raise ArgumentError, "account has no email" if hmac.nil?

    encryptor.encrypt_and_sign({ "a" => account.id, "h" => hmac, "x" => (issued_at + TOKEN_TTL).to_i }, purpose: PURPOSE)
  end

  def url_for(token, base_url:)
    "#{base_url.to_s.chomp('/')}/api/v1/public/email_confirmation/#{token}"
  end

  # The token's contents when it is genuine (expired or not), else nil. No database.
  def read(token)
    data = encryptor.decrypt_and_verify(token.to_s, purpose: PURPOSE)
    data.is_a?(Hash) && data["h"].to_s.match?(/\A\h{64}\z/) && data["x"].is_a?(Integer) ? data : nil
  rescue ActiveSupport::MessageEncryptor::InvalidMessage, ActiveSupport::MessageVerifier::InvalidSignature, ArgumentError
    nil
  end

  # Rack::Attack throttles only bad tokens on the confirm path.
  def genuine?(token) = !read(token).nil?

  # [:ok, Target], [:expired, nil] or [:invalid, nil].
  def resolve(token, now: Time.current)
    data = read(token)
    return [ :invalid, nil ] if data.nil?
    return [ :expired, nil ] if now.to_i >= data["x"]

    id = StaffAbility.strict_id(data["a"])
    account = id && ConsumerAccount.find_by(id: id)
    account ? [ :ok, Target.new(account: account, contact_hmac: data["h"], expires_at: data["x"]) ] : [ :invalid, nil ]
  end

  # :confirmed, :already (confirmed before), :expired, :invalid, :inactive (paused or closed), or
  # :email_changed (the link was for an address the account no longer has).
  def confirm!(token, now: nil)
    status, target = resolve(token, now: now || Time.current)
    return status unless status == :ok

    ConsumerAuthLock.for_account(target.account, now: now) do |locked, at|
      next :invalid if locked.nil?
      # The lock can wait behind another change; the link must still be in date once it's held.
      next :expired if at.to_i >= target.expires_at
      next :inactive unless locked.active?
      next :email_changed unless ConsentEvent.contact_hmac("email", locked.email) == target.contact_hmac
      next :already if locked.email_verified_at.present?

      locked.update!(email_verified_at: at)
      :confirmed
    end
  end

  # The member's "Send the link again". :queued, :rate_limited, :no_email, :already_confirmed, or
  # :queue_failed (the email couldn't be lined up; worth trying again).
  def request!(account, now: nil)
    ConsumerAuthLock.for_account(account, now: now) do |locked, at|
      next :no_email if locked.nil? || !locked.active? || locked.email.blank?
      next :already_confirmed if locked.email_verified_at.present?
      next :rate_limited if rate_limited?(locked, at)

      queued?(NotificationDelivery.queue_for!("email_confirmation", locked)) ? :queued : :queue_failed
    end
  end

  # queue_for! returns nil when the row couldn't be written, and a failed row ("queue_failed") when
  # the job couldn't be queued: neither sends a link.
  def queued?(delivery)
    delivery.present? && delivery.status == "queued"
  end

  # For an automatic send (a new address, emails turned on, signup): the caller already holds the
  # member's lock. address_changed: a new address skips the one-minute gap (never the daily limit).
  # Returns whether a link was queued.
  def queue_automatic(locked, at, address_changed: false)
    return false if locked.nil? || !locked.active? || locked.email.blank? || locked.email_verified_at.present?
    return false if rate_limited?(locked, at, gap: !address_changed)

    queued?(NotificationDelivery.queue_for!("email_confirmation", locked))
  end

  def rate_limited?(account, at, gap: true)
    recent = sent_recently(account, at)
    (gap && recent.where(created_at: (at - RESEND_GAP)..).exists?) || recent.count >= DAILY_LIMIT
  end

  # The last day's confirm emails for the account. One that was never lined up (queue_failed) sent
  # nothing, so it doesn't count against the limits.
  def sent_recently(account, at)
    NotificationDelivery.where(alert_kind: "email_confirmation", subject_id: account.id)
                        .where(created_at: (at - 1.day)..)
                        .where("notification_deliveries.error_code IS DISTINCT FROM 'queue_failed'")
  end

  # Seconds until request! would send again (0 when it would now).
  def retry_after(account, now: Time.current)
    recent = sent_recently(account, now).order(:created_at).pluck(:created_at)
    waits = []
    waits << (recent.last + RESEND_GAP - now) if recent.any?
    waits << (recent[-DAILY_LIMIT] + 1.day - now) if recent.size >= DAILY_LIMIT
    [ waits.max.to_f.ceil, 0 ].max
  end

  # For StaffAlertJob: nil when the email still applies; otherwise why not (confirmed already,
  # address removed, account paused or closed).
  def skip_reason(account)
    return "member_inactive" unless account&.active?
    return "no_member_email" if account.email.blank?

    "already_confirmed" if account.email_verified_at.present?
  end

  # token: the delivery's own (NotificationDelivery#link_token!).
  def email_content(token:, env: ENV)
    base = MemberEmail.api_url(env: env)
    raise InquiryNotificationService::ConfigurationError, "API_PUBLIC_URL unset" if base.nil?

    {
      subject: SUBJECT,
      lines: [
        "Confirm this is your email for Current Guam Rewards:",
        url_for(token, base_url: base),
        "",
        "The link works for 48 hours. If you didn't ask for this, you can ignore this email.",
        "",
        RewardReceiptService::RESPONSIBILITY_LINE
      ]
    }
  end

  # Not memoized: the key comes from MARKETING_CONSENT_KEY each time (specs can change it).
  def encryptor
    ActiveSupport::MessageEncryptor.new(MarketingConsentKey.subkey(:email_confirmation), cipher: "aes-256-gcm",
                                                                                         serializer: JSON, url_safe: true)
  end
end
