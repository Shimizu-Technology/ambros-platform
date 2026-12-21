# Slice N2: the one way to change a member's marketing consent. Each change writes a consent_events
# row and sets the consumer_accounts fast-read columns (sms_/email_marketing_opt_in, *_consent_at,
# *_consent_version) in the caller's transaction, so the two never disagree.
#
# Call it inside ConsumerAuthLock.for_account (or for_phone) for the account: the lock is what makes
# a double submit write one event, and every write raises without an open transaction. A change
# that is already in place for this account writes nothing and returns false, so a second identical
# request is a no-op.
module ConsentRecorder
  COLUMNS = {
    "sms" => { flag: :sms_marketing_opt_in, at: :sms_consent_at, version: :sms_consent_version },
    "email" => { flag: :email_marketing_opt_in, at: :email_consent_at, version: :email_consent_version }
  }.freeze

  module_function

  # Records an opt-in with the exact words shown. The contact is the account's current phone or
  # email. Returns true when a row was written.
  def opt_in!(account:, channel:, source:, version:, text:, at:)
    require_transaction!
    channel = channel.to_s
    hmac = contact_hmac!(account, channel)
    cols = COLUMNS.fetch(channel)
    latest = ConsentEvent.latest_for_contact(channel, hmac)
    already = latest&.action == "opt_in" && latest.consumer_account_id == account.id && account[cols[:flag]]
    return false if already && source != "signup"

    ConsentEvent.create!(channel: channel, action: "opt_in", source: source, contact_hmac: hmac,
                         consumer_account_id: account.id, consent_text_version: version,
                         consent_text: text, occurred_at: at)
    account.update!(cols[:flag] => true, cols[:at] => at, cols[:version] => version)
    true
  end

  # Records an opt-out for the account's current phone or email, or for `contact_hmac` (an unsubscribe
  # link names the exact address it was sent to, which the account may since have changed). Clears
  # the account's flag only when the opted-out contact is the one it holds now. Writes a row unless
  # this account's own newest row for that contact is an opt-out and the contact is still
  # suppressed (another account's opt-out of a shared address doesn't count: each account's record
  # stays complete; another account's later opt-in is overridden). Returns true when a row was
  # written.
  def opt_out!(account:, channel:, source:, at:, contact_hmac: nil, inbound_keyword: nil)
    require_transaction!
    channel = channel.to_s
    current = ConsentEvent.contact_hmac(channel, account_contact(account, channel))
    hmac = contact_hmac || current || raise(ArgumentError, "account has no #{channel} contact")
    cols = COLUMNS.fetch(channel)
    own = ConsentEvent.where(channel: channel, contact_hmac: hmac, consumer_account_id: account.id).newest_first.first
    # A no-op only when nothing would change: this account already opted the contact out AND the
    # contact is suppressed. If another account has since opted the same address back in, this
    # opt-out (an old unsubscribe link, say) is written so the address is suppressed again.
    already = own&.action == "opt_out" && ConsentEvent.latest_for_contact(channel, hmac)&.action == "opt_out"
    written = false
    if !already || source == "signup"
      ConsentEvent.create!(channel: channel, action: "opt_out", source: source, contact_hmac: hmac,
                           consumer_account_id: account.id, inbound_keyword: inbound_keyword, occurred_at: at)
      written = true
    end
    if hmac == current && account[cols[:flag]]
      account.update!(cols[:flag] => false, cols[:at] => nil, cols[:version] => nil)
    end
    written
  end

  # A texted STOP from a number that isn't on any open account: the number itself is suppressed, so
  # an account that later joins with it gets no marketing texts until it opts in again. Writes
  # nothing when the number is already suppressed. Returns true when a row was written.
  def opt_out_contact!(channel:, contact_hmac:, source:, at:, inbound_keyword: nil)
    require_transaction!
    return false if contact_hmac.blank? || ConsentEvent.suppressed?(channel, contact_hmac)

    ConsentEvent.create!(channel: channel.to_s, action: "opt_out", source: source, contact_hmac: contact_hmac,
                         consumer_account_id: nil, inbound_keyword: inbound_keyword, occurred_at: at)
    true
  end

  # A verified Join is a fresh decision even when it repeats the imported flag.
  # Omitted addresses keep the imported contact. A replacement gets its own history.
  def record_imported_signup!(account:, choices:, at:)
    require_transaction!
    email = choices.fetch("email")
    if email && email != account.email
      opt_out!(account: account, channel: "email", source: "signup", at: at) if account.email_marketing_opt_in?
      account.update!(email: email, email_verified_at: nil)
    end
    { "sms" => "sms_signup", "email" => "email" }.each do |channel, key|
      next if account_contact(account, channel).blank?

      version = choices.fetch("#{channel}_version")
      if version && version == ConsentWording.version(key)
        opt_in!(account: account, channel: channel, source: "signup", version: version,
                text: ConsentWording.text!(key, version), at: at)
      else
        opt_out!(account: account, channel: channel, source: "signup", at: at)
      end
    end
  end

  # Signup (slice N2): the Join form's boxes are recorded once the number is verified, so a typed
  # number that isn't the member's never gets an opt-in on file, and the time on record is that
  # verification (`at`). The words are the version the form showed (kept on the account until
  # now); a version that's no longer current can't be proven, so that box is turned off instead.
  def record_signup!(account:, at:)
    require_transaction!
    { "sms" => "sms_signup", "email" => "email" }.each do |channel, key|
      cols = COLUMNS.fetch(channel)
      next unless account[cols[:flag]]

      version = account[cols[:version]]
      if version.present? && version == ConsentWording.version(key) && account_contact(account, channel).present?
        opt_in!(account: account, channel: channel, source: "signup", version: version,
                text: ConsentWording.text(ConsentWording::ENTRIES.fetch(key)), at: at)
      else
        account.update!(cols[:flag] => false, cols[:at] => nil, cols[:version] => nil)
      end
    end
  end

  # Closure (LC-11): every contact the account still has is opted out before it is anonymized, so the
  # number and address stay suppressed after the row forgets them.
  def record_closure!(account:, source:, at:)
    COLUMNS.each_key do |channel|
      next if account_contact(account, channel).blank?

      opt_out!(account: account, channel: channel, source: source, at: at)
    end
  end

  def account_contact(account, channel)
    channel.to_s == "sms" ? account.phone_e164 : account.email
  end

  def require_transaction!
    return if ActiveRecord::Base.connection.transaction_open?

    raise ArgumentError, "ConsentRecorder writes need the caller's transaction (ConsumerAuthLock)"
  end

  def contact_hmac!(account, channel)
    ConsentEvent.contact_hmac(channel, account_contact(account, channel)) ||
      raise(ArgumentError, "account has no #{channel} contact")
  end
end
