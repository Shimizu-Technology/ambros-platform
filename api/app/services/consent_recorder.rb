# Slice N2: the one way to change a member's marketing consent. Each change writes a consent_events
# row and sets the consumer_accounts fast-read columns (sms_/email_marketing_opt_in, *_consent_at,
# *_consent_version) in the caller's transaction, so the two never disagree.
#
# Call it inside ConsumerAuthLock.for_account (or for_phone) for the account: the lock is what makes
# a double submit write one event. A change that is already in place writes nothing and returns
# false, so a second identical request is a no-op.
module ConsentRecorder
  COLUMNS = {
    "sms" => { flag: :sms_marketing_opt_in, at: :sms_consent_at, version: :sms_consent_version },
    "email" => { flag: :email_marketing_opt_in, at: :email_consent_at, version: :email_consent_version }
  }.freeze

  module_function

  # Records an opt-in with the exact words shown. The contact is the account's current phone or
  # email. Returns true when a row was written.
  def opt_in!(account:, channel:, source:, version:, text:, at:)
    channel = channel.to_s
    hmac = contact_hmac!(account, channel)
    cols = COLUMNS.fetch(channel)
    latest = ConsentEvent.latest_for_contact(channel, hmac)
    already = latest&.action == "opt_in" && latest.consumer_account_id == account.id && account[cols[:flag]]
    return false if already

    ConsentEvent.create!(channel: channel, action: "opt_in", source: source, contact_hmac: hmac,
                         consumer_account_id: account.id, consent_text_version: version,
                         consent_text: text, occurred_at: at)
    account.update!(cols[:flag] => true, cols[:at] => at, cols[:version] => version)
    true
  end

  # Records an opt-out for the account's current phone or email (or `contact`, an address the
  # account is moving away from). Always clears the account's flag; writes a row unless that contact
  # is already opted out. Returns true when a row was written.
  def opt_out!(account:, channel:, source:, at:, contact: nil, inbound_keyword: nil)
    channel = channel.to_s
    hmac = contact ? ConsentEvent.contact_hmac(channel, contact) : contact_hmac!(account, channel)
    cols = COLUMNS.fetch(channel)
    written = false
    unless ConsentEvent.latest_for_contact(channel, hmac)&.action == "opt_out"
      ConsentEvent.create!(channel: channel, action: "opt_out", source: source, contact_hmac: hmac,
                           consumer_account_id: account.id, inbound_keyword: inbound_keyword, occurred_at: at)
      written = true
    end
    account.update!(cols[:flag] => false, cols[:at] => nil, cols[:version] => nil) if contact.nil? && account[cols[:flag]]
    written
  end

  # Signup (slice N2): the Join form's boxes are recorded once the number is verified, so a typed
  # number that isn't the member's never gets an opt-in on file. The words are the version the
  # form showed (kept on the account until now); a version that's no longer current can't be
  # proven, so that box is turned off instead.
  def record_signup!(account:, at:)
    { "sms" => "sms_signup", "email" => "email" }.each do |channel, key|
      cols = COLUMNS.fetch(channel)
      next unless account[cols[:flag]]

      version = account[cols[:version]]
      if version.present? && version == ConsentWording.version(key) && account_contact(account, channel).present?
        opt_in!(account: account, channel: channel, source: "signup", version: version,
                text: ConsentWording.text(ConsentWording::ENTRIES.fetch(key)), at: account[cols[:at]] || at)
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

  def contact_hmac!(account, channel)
    ConsentEvent.contact_hmac(channel, account_contact(account, channel)) ||
      raise(ArgumentError, "account has no #{channel} contact")
  end
end
