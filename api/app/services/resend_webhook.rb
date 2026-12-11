require "base64"
require "openssl"

# Slice N4: Resend's delivery webhook (sent through Svix), for campaign tracking and suppression.
#
# Verification follows Svix: RESEND_WEBHOOK_SECRET is "whsec_<base64 key>" (strict base64, at least
# 16 bytes, or nothing is accepted); the signed content is
# "<svix-id>.<svix-timestamp>.<raw body>", HMAC-SHA256 under the decoded key, base64; svix-signature
# holds one or more "v1,<signature>" separated by spaces. A message is refused when the secret is
# unset, no signature matches (compared in constant time), or the timestamp is more than
# TOLERANCE away from now (an old message replayed). Each svix-id is applied once
# (resend_webhook_events), so a retried or replayed message changes nothing the second time.
#
# What each event does, matched to the email by Resend's id (data.email_id):
#   email.delivered   delivered_at (first time only)
#   email.opened      opened_at
#   email.clicked     clicked_at
#   email.bounced     bounced_at and bounce_type; a hard ("Permanent") bounce opts the address out
#                     (consent source "bounce") so nothing is sent to it again
#   email.complained  complained_at, and opts the address out (consent source "complaint")
# A campaign email sent to the test inbox (sandboxed) never suppresses the member. Notify me and
# other member emails (notification_deliveries) are suppressed the same way on a hard bounce or
# complaint. Anything else, or an id we didn't send, is acknowledged and ignored.
module ResendWebhook
  TOLERANCE = 5.minutes
  HANDLED = %w[email.delivered email.opened email.clicked email.bounced email.complained].freeze

  module_function

  # :ok, :not_configured or :invalid.
  def verify(id:, timestamp:, signatures:, body:, env: ENV, now: Time.current)
    key = signing_key(env)
    return :not_configured if key.nil?
    return :invalid if id.to_s.empty? || !timestamp.to_s.match?(/\A\d{1,12}\z/)
    return :invalid if (now.to_i - timestamp.to_i).abs > TOLERANCE.to_i

    expected = Base64.strict_encode64(OpenSSL::HMAC.digest("SHA256", key, "#{id}.#{timestamp}.#{body}"))
    given = signatures.to_s.split(" ").filter_map { |part| part.split(",", 2).then { |v, sig| sig if v == "v1" } }
    given.any? { |sig| ActiveSupport::SecurityUtils.secure_compare(sig, expected) } ? :ok : :invalid
  end

  # The decoded key, or nil when RESEND_WEBHOOK_SECRET is unset, isn't strict base64 after
  # "whsec_", or decodes to fewer than MIN_KEY_BYTES (an empty key would accept anyone's HMAC).
  MIN_KEY_BYTES = 16

  def signing_key(env)
    secret = env["RESEND_WEBHOOK_SECRET"].to_s.strip.delete_prefix("whsec_")
    return nil if secret.empty?

    key = Base64.strict_decode64(secret)
    key.bytesize >= MIN_KEY_BYTES ? key : nil
  rescue ArgumentError
    nil
  end

  # Applies one verified message, with its svix-id, in one transaction: if applying fails, the id
  # isn't kept either and Resend's retry applies it then. Returns :applied, :replayed or :ignored.
  def apply!(id:, payload:, now: Time.current)
    ResendWebhookEvent.transaction { apply_once!(id, payload, now) }
  end

  def apply_once!(id, payload, now)
    type = payload["type"].to_s
    inserted = ResendWebhookEvent.insert_all([ { svix_id: id.to_s.first(255), event_type: type.first(60), received_at: now } ],
                                             unique_by: :svix_id, returning: [ :id ])
    return :replayed if inserted.rows.empty?
    return :ignored unless HANDLED.include?(type)

    data = payload["data"].is_a?(Hash) ? payload["data"] : {}
    email_id = data["email_id"].to_s
    return :ignored if email_id.empty?

    at = parse_time(payload["created_at"]) || now
    row = EmailCampaignRecipient.find_by(provider_message_id: email_id)
    if row
      apply_to_recipient!(row, type, data, at, now)
    else
      delivery = NotificationDelivery.where(alert_kind: NotificationDelivery::MEMBER_KINDS).find_by(provider_message_id: email_id)
      return :ignored if delivery.nil?

      suppress_delivery!(delivery, type, data, now)
    end
    :applied
  end

  # at: when Resend says it happened (the report's times). now: when we heard (the opt-out's time,
  # so it always sorts after the consent it overrides).
  def apply_to_recipient!(row, type, data, at, now)
    case type
    when "email.delivered" then first!(row, :delivered_at, at)
    when "email.opened" then first!(row, :opened_at, at)
    when "email.clicked" then first!(row, :clicked_at, at)
    when "email.bounced"
      # The first bounce's time is kept; a hard bounce always wins the type over a soft one.
      if row.bounced_at.nil?
        row.update!(bounced_at: at, bounce_type: bounce_type(data))
      elsif hard_bounce?(data) && row.bounce_type != "Permanent"
        row.update!(bounce_type: "Permanent")
      end
      suppress_recipient!(row, "bounce", now) if hard_bounce?(data)
    when "email.complained"
      first!(row, :complained_at, at)
      suppress_recipient!(row, "complaint", now)
    end
  end

  def first!(row, column, at)
    row.update!(column => at) if row[column].nil?
  end

  def bounce_type(data)
    raw = data.dig("bounce", "type").to_s
    raw.match?(/\A[A-Za-z_ -]{1,40}\z/) ? raw : "unknown"
  end

  def hard_bounce?(data)
    data.dig("bounce", "type").to_s.casecmp?("Permanent")
  end

  # The address the email went to (named by the unsubscribe token it carried), opted out on the
  # member's account under their lock.
  def suppress_recipient!(row, source, at)
    return if row.sandboxed

    hmac = MarketingUnsubscribe.resolve(row.link_token)&.contact_hmac
    opt_out!(row.consumer_account, source, at, hmac)
  end

  def suppress_delivery!(delivery, type, data, at)
    return if delivery.sandboxed
    return unless type == "email.complained" || (type == "email.bounced" && hard_bounce?(data))

    record = delivery.subject_record
    account = record.is_a?(ConsumerAccount) ? record : record&.consumer_account
    return if account.nil?

    hmac = delivery.link_token.present? ? delivery.link_token_hmac : nil
    opt_out!(account, type == "email.complained" ? "complaint" : "bounce", at, hmac)
  end

  def opt_out!(account, source, at, hmac)
    return if account.nil?

    ConsumerAuthLock.for_account(account) do |locked, _now|
      next if locked.nil?
      next if hmac.nil? && locked.email.blank?

      ConsentRecorder.opt_out!(account: locked, channel: "email", source: source, at: at, contact_hmac: hmac)
    end
  end

  def parse_time(value)
    Time.iso8601(value.to_s)
  rescue ArgumentError
    nil
  end
end
