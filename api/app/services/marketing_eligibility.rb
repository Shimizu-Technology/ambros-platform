# Slice N2: the suppression check every marketing send must call (legal-compliance LC-11). Notify
# me (N3), email campaigns (N4) and text campaigns (N5) ask MarketingEligibility.allowed?(account,
# channel) for each member right before sending, and skip anyone it refuses.
#
# A member may get marketing on a channel only when all of these hold:
#   - the account is active (not pending, paused or closed) and age-verified 21+;
#   - it has a phone (sms) or email (email) and its fast-read flag is on;
#   - the account's newest consent event for its current phone or email is an opt-in (an older
#     address it unsubscribed doesn't count against the new one);
#   - that phone or email isn't suppressed: the newest event for its HMAC, on any account (closed
#     ones included), is an opt-in by this account, and a phone hasn't texted STOP without START
#     since (SmsOptOut: an opt-in made in the app afterwards doesn't override a STOP); and
#   - for email, the address is confirmed (email_verified_at, set by the link EmailConfirmation
#     sends; slice N3).
#
# Quiet hours and the monthly text cap belong to the sender (N5), not here.
module MarketingEligibility
  Result = Data.define(:allowed, :reason) do
    alias_method :allowed?, :allowed
  end

  module_function

  def allowed?(account, channel)
    check(account, channel).allowed?
  end

  # The answer and, when refused, why: :not_active, :not_age_verified, :no_contact, :not_opted_in,
  # :suppressed or :email_unverified.
  def check(account, channel)
    channel = channel!(channel)
    stopped = channel == "sms" && SmsOptOut.opted_out?(account&.phone_e164)
    decide(account, channel, stopped) do |hmac|
      own = ConsentEvent.where(consumer_account_id: account.id, channel: channel, contact_hmac: hmac).newest_first.first
      [ own, ConsentEvent.latest_for_contact(channel, hmac) ]
    end
  end

  # Slice N4: the same answer for many accounts at once, in two queries, plus one for the STOP list
  # when the channel is sms (a campaign's audience preview and each send batch).
  # { account id => Result }.
  def check_many(accounts, channel)
    channel = channel!(channel)
    accounts = accounts.compact
    hmacs = accounts.to_h { |a| [ a.id, ConsentEvent.contact_hmac(channel, ConsentRecorder.account_contact(a, channel)) ] }
    wanted = hmacs.values.compact.uniq
    own = {}
    latest = {}
    unless wanted.empty?
      ConsentEvent.select("DISTINCT ON (consumer_account_id, contact_hmac) consent_events.*")
                  .where(channel: channel, consumer_account_id: hmacs.keys, contact_hmac: wanted)
                  .order(:consumer_account_id, :contact_hmac, occurred_at: :desc, id: :desc)
                  .each { |event| own[[ event.consumer_account_id, event.contact_hmac ]] = event }
      ConsentEvent.select("DISTINCT ON (contact_hmac) consent_events.*")
                  .where(channel: channel, contact_hmac: wanted)
                  .order(:contact_hmac, occurred_at: :desc, id: :desc)
                  .each { |event| latest[event.contact_hmac] = event }
    end
    stopped = stopped_account_ids(accounts, channel)
    accounts.to_h do |account|
      [ account.id, decide(account, channel, stopped.include?(account.id)) { |hmac| [ own[[ account.id, hmac ]], latest[hmac] ] } ]
    end
  end

  # The rules, in order. The block gets the contact's HMAC and returns [this account's newest event
  # for it, the newest event for it on any account].
  def decide(account, channel, sms_stopped = false)
    return refuse(:not_active) unless account&.active?
    return refuse(:not_age_verified) unless account.age_verified?

    contact = ConsentRecorder.account_contact(account, channel)
    return refuse(:no_contact) if contact.blank?
    return refuse(:suppressed) if sms_stopped
    return refuse(:not_opted_in) unless account[ConsentRecorder::COLUMNS.fetch(channel)[:flag]]

    own, latest = yield ConsentEvent.contact_hmac(channel, contact)
    return refuse(:not_opted_in) unless own&.action == "opt_in"
    return refuse(:suppressed) unless latest&.action == "opt_in" && latest.consumer_account_id == account.id
    return refuse(:email_unverified) if channel == "email" && account.email_verified_at.nil?

    Result.new(allowed: true, reason: nil)
  end

  # Ids of the accounts whose phone texted STOP (SmsOptOut). Empty, with no digests computed and no
  # query, for email; for sms each phone is digested once and looked up in one query.
  def stopped_account_ids(accounts, channel)
    return Set.new unless channel == "sms"

    digests = accounts.each_with_object({}) do |account, by_id|
      by_id[account.id] = ConsumerPhone.digest(account.phone_e164) if account.phone_e164.present?
    end
    return Set.new if digests.empty?

    found = SmsOptOut.where(phone_digest: digests.values.uniq).pluck(:phone_digest).to_set
    digests.filter_map { |id, digest| id if found.include?(digest) }.to_set
  end

  def channel!(channel)
    channel = channel.to_s
    raise ArgumentError, "unknown channel #{channel.inspect}" unless ConsentEvent::CHANNELS.include?(channel)

    channel
  end

  def refuse(reason)
    Result.new(allowed: false, reason: reason)
  end
end
