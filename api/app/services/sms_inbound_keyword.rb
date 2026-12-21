require "digest"

# A text a member sent to our number (ClickSend's inbound webhook), matched to a keyword by its
# first word, any case, punctuation ignored:
#
#   STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, OPTOUT, OPT OUT, REVOKE
#       Records an SMS opt-out (consent_events, source "keyword", the word in inbound_keyword) for
#       the number, on its open account when there is one (which also turns off the account's
#       sms_marketing_opt_in) and for the bare number when there isn't. MarketingEligibility then
#       refuses marketing texts to that number on every account until a member opts in again in the
#       app. Also writes an audit log entry ("consumer.sms_keyword_opt_out"). Replies once to
#       confirm.
#   HELP, INFO
#       Replies with fixed help text naming the member support contact (MemberSupportContact).
#   START, UNSTOP
#       Replies, and changes nothing. Marketing texts come back only when the member opts in again
#       in the app, where the consent wording is shown and recorded (ConsentRecorder.opt_in!): a
#       texted START carries no wording we could prove the member agreed to.
#   anything else
#       Ignored (kept as "other" for the once-only check).
#
# Sign-in codes after STOP: we keep texting a code when someone asks for one on the sign-in screen.
# Each one is a single transactional message sent only because that person just asked for it, never
# a marketing text, and refusing would lock a phone-only member out of their points. The STOP reply
# says so. If the provider or carrier blocks the number after STOP, the send fails, the code is
# never usable, and the member can sign in by email.
#
# Applied once per provider message id (sms_inbound_messages), so a webhook the provider retries
# records and replies nothing more. Nothing from the text (number or body) is stored or logged.
module SmsInboundKeyword
  STOP_WORDS = %w[STOP STOPALL UNSUBSCRIBE CANCEL END QUIT OPTOUT REVOKE].freeze
  HELP_WORDS = %w[HELP INFO].freeze
  START_WORDS = %w[START UNSTOP].freeze

  # Plain GSM characters so each reply is cheap and renders on every handset.
  STOP_REPLY = "Current Guam Rewards: you won't get offers by text from us. Sign-in codes you ask for " \
               "will still be sent. Reply HELP for help.".freeze
  START_REPLY = "Current Guam Rewards: thanks. To get offers by text again, turn them on in your Rewards " \
                "settings in the Current Guam app. Reply STOP to opt out.".freeze

  module_function

  def help_reply(contact = MemberSupportContact.current)
    "Current Guam Rewards: sign-in codes and, if you opted in, offers. Msg freq varies. " \
      "Help: #{MemberSupportContact.reach(contact)}. Reply STOP to stop offers. Msg & data rates may apply."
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
      opt_out!(phone, word, now) if inbound_id && keyword == "stop" && phone
    end
    return :replayed if inbound_id.nil?

    reply!(phone, keyword, inbound_id, env: env) if phone && keyword != "other"
    :applied
  end

  def opt_out!(phone, word, now)
    ConsumerAuthLock.for_phone(phone, now: now) do |account, at|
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

  # After the opt-out has committed: a failed reply never undoes it. Sent only while texting is on.
  def reply!(phone, keyword, inbound_id, env:)
    return unless SmsSignIn.keyword_replies_enabled?(env: env) && SmsSignIn.provider(env: env)

    body = { "stop" => STOP_REPLY, "start" => START_REPLY }[keyword] || help_reply
    SmsSender.deliver(purpose: "keyword_reply", idempotency_key: "reply:#{inbound_id}", phone_e164: phone, body: body, env: env)
  rescue StandardError => e
    Rails.logger.warn("[SmsInboundKeyword] Reply failed: #{e.class}")
  end
end
