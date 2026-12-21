require "rails_helper"

# Members' replies to our SMS number (ClickSend's inbound webhook): STOP stops every text to the
# number (sign-in codes included) and records a marketing opt-out, HELP answers with the support
# contact, and START turns sign-in codes back on but never offers by text (those need an opt-in in
# the app).
# Replies go through SmsTestProvider: no real SMS is ever sent from a spec.
RSpec.describe "ClickSend inbound SMS webhook", type: :request do
  let(:token) { "spec-inbound-token-#{'x' * 32}" }
  let(:phone) { demo_phone(61) }

  before do
    stub_env("CLICKSEND_INBOUND_TOKEN" => token, "OTP_DELIVERY_MODE" => "sms", "SMS_SIGN_IN_ENABLED" => "1",
             "SMS_PROVIDER" => "test", "PLATFORM_MODE" => nil, "SMS_KEYWORD_REPLIES_ENABLED" => nil, "SMS_DAILY_SEND_CAP" => nil)
  end

  # ClickSend posts a form; JSON works the same.
  def inbound!(body, from: phone, message_id: "msg-#{SecureRandom.hex(6)}", token: self.token, json: false)
    params = { from: from, to: "+1671555#{"0100"}", body: body, message_id: message_id, timestamp: Time.current.to_i.to_s }
    if json
      post "/api/v1/webhooks/clicksend/inbound?token=#{CGI.escape(token.to_s)}", params: params.to_json,
                                                                                    headers: { "Content-Type" => "application/json" }
    else
      post "/api/v1/webhooks/clicksend/inbound?token=#{CGI.escape(token.to_s)}", params: params
    end
  end

  def sms_member!(target = phone)
    account = create_active_member!(target)
    ActiveRecord::Base.transaction do
      version = ConsentWording.version("sms_signup")
      ConsentRecorder.opt_in!(account: account, channel: "sms", source: "signup", version: version,
                              text: ConsentWording.text!("sms_signup", version), at: 1.minute.ago)
    end
    account.reload
  end

  describe "who may call it" do
    it "refuses everything with 503 when the token is unset or too short" do
      [ nil, "short-token" ].each do |configured|
        stub_env("CLICKSEND_INBOUND_TOKEN" => configured)
        inbound!("STOP", token: configured || "anything")
        expect(response).to have_http_status(:service_unavailable)
      end
      expect(SmsInboundMessage.count).to eq(0)
    end

    it "reads the token from the query string only" do
      post "/api/v1/webhooks/clicksend/inbound", params: { token: token, from: phone, body: "STOP", message_id: "m-1" }

      expect(response).to have_http_status(:unauthorized)
      expect(SmsInboundMessage.count).to eq(0)
    end

    context "with a fresh rate-limit store" do
      around do |example|
        original_store = Rack::Attack.cache.store
        Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
        example.run
      ensure
        Rack::Attack.cache.store = original_store
      end

      it "answers 429 once one IP has sent too many wrong tokens" do
        stub_const("Rack::Attack::CLICKSEND_WEBHOOK_FAILURE_LIMIT", 2)

        2.times do
          inbound!("STOP", token: "wrong-#{token}")
          expect(response).to have_http_status(:unauthorized)
        end
        inbound!("STOP", token: "wrong-#{token}")

        expect(response).to have_http_status(:too_many_requests)
        expect(response.headers["Retry-After"]).to eq(10.minutes.to_i.to_s)
      end

      it "caps calls per IP with CLICKSEND_WEBHOOK_RATE_LIMIT" do
        stub_const("Rack::Attack::CLICKSEND_WEBHOOK_THROTTLE_LIMIT", 2)

        2.times do |i|
          inbound!("thanks", from: demo_phone(30 + i))
          expect(response).to have_http_status(:ok)
        end
        inbound!("thanks", from: demo_phone(32))

        expect(response).to have_http_status(:too_many_requests)
      end
    end

    it "refuses a wrong or missing token with 401 and changes nothing" do
      account = sms_member!
      inbound!("STOP", token: "#{token}x")
      expect(response).to have_http_status(:unauthorized)
      inbound!("STOP", token: "")
      expect(response).to have_http_status(:unauthorized)

      expect(SmsInboundMessage.count).to eq(0)
      expect(account.reload.sms_marketing_opt_in).to be(true)
      expect(SmsTestProvider.outbox).to be_empty
    end
  end

  describe "STOP" do
    it "opts the member's number out of marketing texts, audits it and confirms once" do
      account = sms_member!
      expect(MarketingEligibility.allowed?(account, "sms")).to be(true)

      inbound!("Stop.", message_id: "msg-stop-1")

      expect(response).to have_http_status(:ok)
      expect(account.reload.sms_marketing_opt_in).to be(false)
      event = ConsentEvent.where(channel: "sms").newest_first.first
      expect(event).to have_attributes(action: "opt_out", source: "keyword", inbound_keyword: "STOP",
                                       consumer_account_id: account.id,
                                       contact_hmac: ConsentEvent.contact_hmac("sms", phone))
      expect(MarketingEligibility.check(account, "sms").reason).to eq(:suppressed)
      expect(SmsOptOut.opted_out?(phone)).to be(true)
      expect(SmsOptOut.sole.phone_digest).to eq(ConsumerPhone.digest(phone))
      audit = AuditLog.find_by!(action: "consumer.sms_keyword_opt_out")
      expect(audit).to have_attributes(actor_role: "system", target_type: "ConsumerAccount", target_id: account.id.to_s)
      expect(audit.metadata_json.to_s).not_to include(phone)

      reply = SmsTestProvider.outbox.sole
      expect(reply.to).to eq(phone)
      expect(reply.body).to eq(SmsInboundKeyword::STOP_REPLY)
      expect(SmsDelivery.sole).to have_attributes(purpose: "keyword_reply", status: "sent")

      # ClickSend retries the same message: nothing more is recorded or sent.
      inbound!("Stop.", message_id: "msg-stop-1")
      expect(response).to have_http_status(:ok)
      expect(ConsentEvent.where(channel: "sms", action: "opt_out").count).to eq(1)
      expect(SmsTestProvider.outbox.size).to eq(1)
    end

    it "accepts the other stop words, in any case, as a form or JSON" do
      %w[unsubscribe CANCEL end Quit STOPALL revoke].each_with_index do |word, i|
        inbound!("#{word} please", from: demo_phone(70 + i), json: i.odd?)
        expect(response).to have_http_status(:ok)
      end
      inbound!("opt out", from: demo_phone(80))

      expect(ConsentEvent.where(channel: "sms", action: "opt_out", source: "keyword").count).to eq(7)
    end

    it "suppresses a number on no account, so an account that later joins with it gets no marketing texts" do
      inbound!("STOP", from: demo_phone(90))

      hmac = ConsentEvent.contact_hmac("sms", demo_phone(90))
      expect(ConsentEvent.suppressed?("sms", hmac)).to be(true)
      expect(ConsentEvent.latest_for_contact("sms", hmac).consumer_account_id).to be_nil
      expect(AuditLog.find_by!(action: "consumer.sms_keyword_opt_out").target_type).to eq("SmsOptOut")

      account = create_active_member!(demo_phone(90))
      account.update!(sms_marketing_opt_in: true, sms_consent_at: Time.current)
      expect(MarketingEligibility.allowed?(account, "sms")).to be(false)
    end

    it "refuses texted codes to the number until it texts START, which never turns offers back on" do
      account = sms_member!
      inbound!("STOP")
      SmsTestProvider.reset!
      TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: true) }

      post "/api/v1/rewards/otp", params: { phone: phone }.to_json, headers: json_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("sms_opted_out")
      expect(response.parsed_body["message"]).to include("Text START to our number", "use your email")
      expect(ConsumerOtpChallenge.count).to eq(0)
      expect(SmsTestProvider.outbox).to be_empty

      inbound!("Start")
      expect(SmsOptOut.opted_out?(phone)).to be(false)
      expect(SmsTestProvider.outbox.sole.body).to eq(SmsInboundKeyword::START_REPLY)
      expect(AuditLog.find_by!(action: "consumer.sms_keyword_resumed").metadata_json.to_s).not_to include(phone)
      SmsTestProvider.reset!

      post "/api/v1/rewards/otp", params: { phone: phone }.to_json, headers: json_headers
      expect(response).to have_http_status(:accepted)
      expect(SmsTestProvider.outbox.sole.body).to match(/sign-in code is \d{6}/)
      expect(account.reload.sms_marketing_opt_in).to be(false)
      expect(MarketingEligibility.allowed?(account, "sms")).to be(false)
    end

    it "fails a code that was already queued when STOP arrived, so it is never usable" do
      create_active_member!(phone)
      TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: true) }
      ConsumerOtpDeliveryJob.queue_adapter = :test
      post "/api/v1/rewards/otp", params: { phone: phone }.to_json, headers: json_headers
      job = ConsumerOtpDeliveryJob.queue_adapter.enqueued_jobs.sole

      inbound!("STOP")
      SmsTestProvider.reset!
      ConsumerOtpDeliveryJob.perform_now(*ActiveJob::Arguments.deserialize(job[:args]))

      expect(SmsTestProvider.outbox).to be_empty
      expect(ConsumerOtpChallenge.sole.delivery_failed_at).to be_present
    end

    it "audits every STOP that stops texts again: STOP, START, STOP" do
      sms_member!
      inbound!("STOP")
      inbound!("START")
      inbound!("STOP")

      expect(AuditLog.where(action: "consumer.sms_keyword_opt_out").count).to eq(2)
      expect(AuditLog.where(action: "consumer.sms_keyword_resumed").count).to eq(1)
      expect(SmsOptOut.opted_out?(phone)).to be(true)
    end

    it "audits a STOP after the member already turned offers off in the app" do
      account = sms_member!
      ActiveRecord::Base.transaction do
        ConsentRecorder.opt_out!(account: account, channel: "sms", source: "preferences", at: Time.current)
      end

      inbound!("STOP")

      expect(AuditLog.where(action: "consumer.sms_keyword_opt_out").count).to eq(1)
    end

    it "takes the number's lock for STOP and START, stamping each once the lock is held (no time passed in)" do
      allow(ConsumerAuthLock).to receive(:for_phone).and_call_original

      inbound!("STOP")
      inbound!("START")

      expect(ConsumerAuthLock).to have_received(:for_phone).with(phone, now: nil).twice
    end

    it "keeps marketing texts suppressed while the number is stopped, even after an in-app opt-in" do
      account = sms_member!
      other = sms_member!(demo_phone(62))
      inbound!("STOP")

      # Even if consent were turned back on directly, a stopped number stays suppressed.
      ActiveRecord::Base.transaction do
        version = ConsentWording.version("sms_signup")
        ConsentRecorder.opt_in!(account: account.reload, channel: "sms", source: "staff", version: version,
                                text: ConsentWording.text!("sms_signup", version), at: Time.current)
      end
      expect(MarketingEligibility.check(account.reload, "sms").reason).to eq(:suppressed)
      bulk = MarketingEligibility.check_many([ account, other ], "sms")
      expect(bulk[account.id].reason).to eq(:suppressed)
      expect(bulk[other.id].allowed?).to be(true)

      # An email campaign never looks up the STOP list, so it digests no phone numbers.
      allow(ConsumerPhone).to receive(:digest).and_call_original
      allow(SmsOptOut).to receive(:where).and_call_original
      MarketingEligibility.check_many([ account, other ], "email")
      expect(ConsumerPhone).not_to have_received(:digest)
      expect(SmsOptOut).not_to have_received(:where)

      inbound!("START")
      expect(MarketingEligibility.allowed?(account.reload, "sms")).to be(true)
    end

    it "refuses turning offers by text on in the app until the number texts START" do
      account = sms_member!
      inbound!("STOP")
      token = member_access_token(account.reload)
      payload = { sms_marketing_opt_in: true, sms_consent_text_version: ConsentWording.version("sms_app") }

      patch "/api/v1/rewards/me", params: payload.to_json, headers: json_headers(bearer(token))
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("sms_opted_out")
      expect(account.reload.sms_marketing_opt_in).to be(false)

      inbound!("START")
      patch "/api/v1/rewards/me", params: payload.to_json, headers: json_headers(bearer(token))
      expect(response).to have_http_status(:ok)
      expect(account.reload.sms_marketing_opt_in).to be(true)
    end

    it "records the opt-out but sends no reply while texting is off" do
      account = sms_member!
      stub_env("SMS_SIGN_IN_ENABLED" => nil)

      inbound!("STOP")

      expect(account.reload.sms_marketing_opt_in).to be(false)
      expect(SmsTestProvider.outbox).to be_empty
    end
  end

  describe "HELP and START" do
    it "answers HELP with the member support contact and changes nothing" do
      account = sms_member!

      inbound!("help")

      reply = SmsTestProvider.outbox.sole
      expect(reply.body).to eq(SmsInboundKeyword.help_reply)
      expect(reply.body).to include(MemberSupportContact.reach, "Reply STOP", "Msg&data rates may apply")
      expect(reply.body).to be_ascii_only
      expect(reply.body.length).to be <= 160
      expect(account.reload.sms_marketing_opt_in).to be(true)
    end

    it "keeps every reply to one text and plain GSM characters" do
      [ SmsInboundKeyword::STOP_REPLY, SmsInboundKeyword::START_REPLY, SmsInboundKeyword.help_reply ].each do |text|
        expect(text.length).to be <= 160
        expect(text).to be_ascii_only
      end
    end

    it "answers START without opting back in: the member turns offers on in the app" do
      account = sms_member!
      inbound!("STOP")
      inbound!("START")

      expect(SmsTestProvider.outbox.last.body).to eq(SmsInboundKeyword::START_REPLY)
      expect(ConsentEvent.where(channel: "sms", action: "opt_in").count).to eq(1) # the signup one
      expect(account.reload.sms_marketing_opt_in).to be(false)
      expect(MarketingEligibility.allowed?(account, "sms")).to be(false)
    end

    it "ignores anything else, and stops replying when SMS_KEYWORD_REPLIES_ENABLED=0" do
      inbound!("thanks, see you there")
      expect(SmsInboundMessage.sole.keyword).to eq("other")
      expect(SmsTestProvider.outbox).to be_empty

      stub_env("SMS_KEYWORD_REPLIES_ENABLED" => "0")
      inbound!("HELP")
      expect(SmsTestProvider.outbox).to be_empty
    end
  end

  it "filters every ClickSend inbound field that can hold a number, a text or an account name" do
    filter = ActiveSupport::ParameterFilter.new(Rails.application.config.filter_parameters)
    keys = %w[from to body sms originalbody original_body OriginalBody customstring custom_string
              originalsenderid original_sender_id username token]
    filtered = filter.filter(keys.index_with { |key| "value-of-#{key}" })

    keys.each { |key| expect(filtered[key]).to eq("[FILTERED]"), "#{key} was logged" }
    expect(filter.filter("timestamp" => "1", "keyword" => "STOP")).to eq("timestamp" => "1", "keyword" => "STOP")
  end

  it "keeps the number, the text and the token out of the logs and the stored rows" do
    log = capture_rails_log { inbound!("STOP right now") }

    expect(log).not_to include(phone)
    expect(log).not_to include(phone[2..])
    expect(log).not_to include("right now")
    expect(log).not_to include(token)
    row = SmsInboundMessage.sole
    expect(row.attributes.values.map(&:to_s).join(" ")).not_to include(phone[2..])
    expect(row.phone_digest).to eq(ConsumerPhone.digest(phone))
  end
end
