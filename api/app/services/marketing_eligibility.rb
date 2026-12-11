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
#     ones included), is an opt-in by this account; and
#   - for email, the address is confirmed (email_verified_at). Verification ships with N3; until
#     then no marketing email goes out.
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
    channel = channel.to_s
    raise ArgumentError, "unknown channel #{channel.inspect}" unless ConsentEvent::CHANNELS.include?(channel)
    return refuse(:not_active) unless account&.active?
    return refuse(:not_age_verified) unless account.age_verified?

    contact = ConsentRecorder.account_contact(account, channel)
    return refuse(:no_contact) if contact.blank?
    return refuse(:not_opted_in) unless account[ConsentRecorder::COLUMNS.fetch(channel)[:flag]]
    hmac = ConsentEvent.contact_hmac(channel, contact)
    own = ConsentEvent.where(consumer_account_id: account.id, channel: channel, contact_hmac: hmac).newest_first.first
    return refuse(:not_opted_in) unless own&.action == "opt_in"

    latest = ConsentEvent.latest_for_contact(channel, hmac)
    return refuse(:suppressed) unless latest&.action == "opt_in" && latest.consumer_account_id == account.id
    return refuse(:email_unverified) if channel == "email" && account.email_verified_at.nil?

    Result.new(allowed: true, reason: nil)
  end

  def refuse(reason)
    Result.new(allowed: false, reason: reason)
  end
end
