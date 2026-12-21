# Sends one text through SmsSignIn's provider, at most once per idempotency key.
#
# 1. Refuses (sends nothing, writes nothing) when texting is off. A sign-in code is also refused
#    when the number is outside the served countries (ConsumerPhone.country_allowed?, default +1;
#    the request is refused earlier too), when it is opted out (SmsOptOut, a texted STOP), or once
#    the SMS_DAILY_SEND_CAP is reached. A keyword reply (STOP, HELP, START) is never refused for the
#    country or the cap: carriers require that reply, and it only ever answers a text the number
#    sent us. For a code, the opt-out check, the cap check and the claim run together under
#    ConsumerAuthLock.for_phone, the lock a STOP or START takes, so a STOP can't slip in between the
#    check and the claim; the lock is released before the provider call.
# 2. Claims an sms_deliveries row for the key (unique index). If the row already exists, an earlier
#    run sent (or tried to send) this text: nothing is sent again, whatever its status. That is the
#    once-only guard for a ConsumerOtpDeliveryJob run twice after a worker restart. The existing row
#    is looked up FIRST, before the flag, the opt-out or the cap, so a rerun never turns an
#    already-sent code into a failed one.
# 3. Calls the provider once (never retried) and records its message id and status.
#
# Logs show the last four digits and a status word only: never the number, the body or the code.
module SmsSender
  # { delivered:, status:, message_id: }. For a duplicate, the first attempt owns the outcome:
  # delivered unless that attempt is recorded as failed (one still "sending" counts as delivered).
  def self.deliver(purpose:, idempotency_key:, phone_e164:, body:, challenge_id: nil, env: ENV, now: Time.current)
    existing = SmsDelivery.find_by(idempotency_key: idempotency_key)
    return duplicate(existing, purpose, phone_e164) if existing

    provider = SmsSignIn.provider(env: env)
    raise ConsumerOtpDelivery::DeliveryUnavailable, "SMS sending is off or unconfigured" if provider.nil?

    claim_args = { purpose: purpose, key: idempotency_key, provider: provider.name, phone_e164: phone_e164,
                   challenge_id: challenge_id, now: now }
    row = purpose == "otp" ? claim_code(claim_args, env: env, now: now) : claim(**claim_args)
    return refused(row.to_s, phone_e164) if row.is_a?(Symbol)
    # Another run claimed it between the lookup and the insert.
    return duplicate(SmsDelivery.find_by!(idempotency_key: idempotency_key), purpose, phone_e164) if row.nil?

    result = send_once(provider, row, phone_e164, body, idempotency_key)
    Rails.logger.info("[SmsSender] #{purpose} to #{ConsumerPhone.masked(phone_e164)}: #{result.status}")
    { delivered: result.delivered, status: result.status, message_id: result.message_id }
  end

  # A sign-in code's checks and claim, in one short transaction under the number's lock. Returns the
  # claimed row, nil (another run already claimed this key: the caller reports that run's outcome)
  # or the refusal as a Symbol. The existing claim is looked up again first, under the lock, so a
  # duplicate run never reports an already-texted code as opted out or capped (which would fail it).
  def self.claim_code(claim_args, env:, now:)
    phone_e164 = claim_args.fetch(:phone_e164)
    return :unsupported_destination unless ConsumerPhone.country_allowed?(phone_e164, env: env)

    ConsumerAuthLock.for_phone(phone_e164, now: now) do |_account, _at|
      next nil if SmsDelivery.exists?(idempotency_key: claim_args.fetch(:key))
      next :opted_out if SmsOptOut.opted_out?(phone_e164)
      next :daily_cap_reached if SmsSignIn.cap_reached?(env: env, now: now)

      claim(**claim_args)
    end
  end

  def self.claim(purpose:, key:, provider:, phone_e164:, challenge_id:, now:)
    inserted = SmsDelivery.insert_all(
      [ { purpose: purpose, idempotency_key: key, provider: provider, phone_digest: ConsumerPhone.digest(phone_e164),
          phone_last_four: ConsumerPhone.last_four(phone_e164), consumer_otp_challenge_id: challenge_id,
          status: "sending", created_at: now, updated_at: now } ],
      unique_by: :idempotency_key, returning: [ :id ]
    )
    id = inserted.rows.first&.first
    id && SmsDelivery.find(id)
  end

  def self.send_once(provider, row, phone_e164, body, key)
    result = provider.send_sms(to: phone_e164, body: body, reference: key)
    row.update!(status: result.delivered ? "sent" : "failed", provider_message_id: result.message_id,
                error_code: result.delivered ? nil : result.status.to_s.first(60), sent_at: result.delivered ? Time.current : nil)
    result
  rescue StandardError => e
    # Class name only: a message could echo the number or the body.
    row.update_columns(status: "failed", error_code: e.class.name.first(60), updated_at: Time.current)
    SmsProviderResult.failed("error")
  end

  def self.duplicate(row, purpose, phone_e164)
    Rails.logger.info("[SmsSender] #{purpose} to #{ConsumerPhone.masked(phone_e164)} already attempted (#{row.status}); not sent again")
    { delivered: row.status != "failed", status: "duplicate", message_id: row.provider_message_id }
  end

  def self.refused(status, phone_e164)
    Rails.logger.warn("[SmsSender] Not sent to #{ConsumerPhone.masked(phone_e164)}: #{status}")
    { delivered: false, status: status, message_id: nil }
  end
end
