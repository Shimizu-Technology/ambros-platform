# Slice N2: the suppression check every marketing send must call (legal-compliance LC-11). Notify
# me (N3), email campaigns (N4) and text campaigns (N5) ask MarketingEligibility.allowed?(account,
# channel) for each member right before sending, and skip anyone it refuses.
#
# A member may get marketing on a channel only when all of these hold:
#   - the account is active (not pending, paused or closed) and age-verified 21+;
#   - it has a phone (sms) or email (email) and its fast-read flag is on;
#   - the account's newest consent event on that channel is an opt-in; and
#   - that phone or email isn't suppressed: the newest event for its HMAC, on any account (closed
#     ones included), is an opt-in by this account.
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

  # The answer and, when refused, why: :not_active, :not_age_verified, :no_contact, :not_opted_in or
  # :suppressed.
  def check(account, channel)
    channel = channel.to_s
    raise ArgumentError, "unknown channel #{channel.inspect}" unless ConsentEvent::CHANNELS.include?(channel)
    return refuse(:not_active) unless account&.active?
    return refuse(:not_age_verified) unless account.age_verified?

    contact = ConsentRecorder.account_contact(account, channel)
    return refuse(:no_contact) if contact.blank?
    return refuse(:not_opted_in) unless account[ConsentRecorder::COLUMNS.fetch(channel)[:flag]]
    return refuse(:not_opted_in) unless ConsentEvent.latest_for_account(account.id, channel)&.action == "opt_in"

    latest = ConsentEvent.latest_for_contact(channel, ConsentEvent.contact_hmac(channel, contact))
    return refuse(:suppressed) unless latest&.action == "opt_in" && latest.consumer_account_id == account.id

    Result.new(allowed: true, reason: nil)
  end

  def refuse(reason)
    Result.new(allowed: false, reason: reason)
  end
end
