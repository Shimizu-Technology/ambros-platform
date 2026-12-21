require "digest"

# A text a member sent to our number (ClickSend's inbound webhook), matched to a keyword by its
# first word, any case, punctuation ignored:
#
#   STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, OPTOUT, OPT OUT, REVOKE
#       A full opt-out from our texts, the way toll-free and carrier STOP handling treats it:
#       - SmsOptOut records the number, and no text of any kind goes to it, sign-in codes included.
#         Asking for a code by phone answers `sms_opted_out` (sign in by email, or text START).
#       - An SMS marketing opt-out is recorded too (consent_events, source "keyword", the word in
#         inbound_keyword), on the number's open account when there is one (which also turns off its
#         sms_marketing_opt_in) and for the bare number when there isn't.
#       - An audit log entry ("consumer.sms_keyword_opt_out"), and one confirmation reply.
#   HELP, INFO
#       Replies with fixed help text naming the member support contact (MemberSupportContact).
#   START, UNSTOP
#       Turns texted sign-in codes back on (removes the SmsOptOut row; audit
#       "consumer.sms_keyword_resumed") and replies. It NEVER turns marketing texts back on: those
#       come back only when the member opts in again in the app, where the consent wording is shown
#       and recorded (ConsentRecorder.opt_in!), since a texted START carries no wording we could
#       prove the member agreed to.
#   anything else
#       Ignored (kept as "other" for the once-only check).
#
# Applied once per provider message id (sms_inbound_messages), so a webhook the provider retries
# records and replies nothing more. Nothing from the text (number or body) is stored or logged.
module SmsInboundKeyword
  STOP_WORDS = %w[STOP STOPALL UNSUBSCRIBE CANCEL END QUIT OPTOUT REVOKE].freeze
  HELP_WORDS = %w[HELP INFO].freeze
  START_WORDS = %w[START UNSTOP].freeze

  # Plain GSM characters (straight apostrophes) so each reply is one cheap segment and renders on
  # every handset. STOP uses the standard full opt-out confirmation.
  STOP_REPLY = "Current Guam Rewards: You have been unsubscribed and will get no more texts from us. " \
               "Reply START to get sign-in codes again.".freeze
  START_REPLY = "Current Guam Rewards: sign-in codes by text are back on. Offers by text stay off unless " \
                "you turn them on in the app. Reply STOP to opt out.".freeze

  module_function

  # One segment (160 characters) with the default support email; a long support contact can push
  # it into two.
  def help_reply(contact = MemberSupportContact.current)
    "Current Guam Rewards: sign-in codes, and offers if you opted in. Help: #{MemberSupportContact.reach(contact)}. " \
      "Msg&data rates may apply. Reply STOP to opt out."
  end

  # [keyword, the word as typed (upcased)]. keyword: "stop", "help", "start" or "other".
  def classify(body)
    words = body.to_s.upcase.gsub(/[^A-Z ]/, " ").split
    first = words.first.to_s
    first = "OPTOUT" if first == "OPT" && words[1] == "OUT"
    keyword =
      if STOP_WORDS.include?(first) then "stop"
      elsif HELP_WORDS.include?(first) then "help"
      elsif START_WORDS.include?(first) then "start"
      else "other"
      end
    [ keyword, keyword == "other" ? nil : first ]
  end

  # Returns :applied or :replayed.
  def apply!(provider:, provider_message_id:, from:, body:, received_at: nil, env: ENV, now: Time.current)
    phone = ConsumerPhone.normalize(from.to_s)
    keyword, word = classify(body)
    message_id = provider_message_id.to_s.strip.first(128).presence ||
                 "sha256:#{Digest::SHA256.hexdigest([ from, body, received_at ].join("\u0000"))}"

    inbound_id = nil
    SmsInboundMessage.transaction do
      inserted = SmsInboundMessage.insert_all(
        [ { provider: provider, provider_message_id: message_id, keyword: keyword,
            phone_digest: phone && ConsumerPhone.digest(phone), received_at: now, created_at: now, updated_at: now } ],
        unique_by: %i[provider provider_message_id], returning: [ :id ]
      )
      inbound_id = inserted.rows.first&.first
      if inbound_id && phone
        opt_out!(phone, word, now) if keyword == "stop"
        resume!(phone, word) if keyword == "start"
      end
    end
    return :replayed if inbound_id.nil?

    reply!(phone, keyword, inbound_id, env: env) if phone && keyword != "other"
    :applied
  end

  def opt_out!(phone, word, now)
    ConsumerAuthLock.for_phone(phone, now: now) do |account, at|
      SmsOptOut.record!(phone, keyword: word, at: at)
      hmac = ConsentEvent.contact_hmac("sms", phone)
      written =
        if account
          ConsentRecorder.opt_out!(account: account, channel: "sms", source: "keyword", at: at,
                                   contact_hmac: hmac, inbound_keyword: word)
        else
          ConsentRecorder.opt_out_contact!(channel: "sms", contact_hmac: hmac, source: "keyword", at: at,
                                           inbound_keyword: word)
        end
      next unless written

      AuditLog.record!(actor: nil, actor_role: "system", action: "consumer.sms_keyword_opt_out",
                       target_type: account ? "ConsumerAccount" : "ConsentEvent",
                       target_id: account ? account.id : ConsentEvent.latest_for_contact("sms", hmac).id,
                       metadata: { keyword: word, had_account: account.present? })
    end
  end

  # Sign-in codes only; marketing consent is untouched.
  def resume!(phone, word)
    return unless SmsOptOut.clear!(phone)

    AuditLog.record!(actor: nil, actor_role: "system", action: "consumer.sms_keyword_resumed",
                     target_type: "SmsOptOut", target_id: ConsumerPhone.digest(phone).first(16), metadata: { keyword: word })
  end

  # After the opt-out has committed: a failed reply never undoes it. Sent only while texting is on.
  def reply!(phone, keyword, inbound_id, env:)
    return unless SmsSignIn.keyword_replies_enabled?(env: env) && SmsSignIn.provider(env: env)

    body = { "stop" => STOP_REPLY, "start" => START_REPLY }[keyword] || help_reply
    SmsSender.deliver(purpose: "keyword_reply", idempotency_key: "reply:#{inbound_id}", phone_e164: phone, body: body, env: env)
  rescue StandardError => e
    Rails.logger.warn("[SmsInboundKeyword] Reply failed: #{e.class}")
  end
end
