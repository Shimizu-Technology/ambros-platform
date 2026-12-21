require "rails_helper"

# Members' replies to our SMS number (ClickSend's inbound webhook): STOP records an opt-out, HELP
# answers with the support contact, START changes nothing until the member opts in again in the app.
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
      expect(MarketingEligibility.check(account, "sms").reason).to eq(:not_opted_in)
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
      expect(AuditLog.find_by!(action: "consumer.sms_keyword_opt_out").target_type).to eq("ConsentEvent")

      account = create_active_member!(demo_phone(90))
      account.update!(sms_marketing_opt_in: true, sms_consent_at: Time.current)
      expect(MarketingEligibility.allowed?(account, "sms")).to be(false)
    end

    it "still texts a sign-in code the member asks for afterwards (transactional, documented)" do
      sms_member!
      inbound!("STOP")
      SmsTestProvider.reset!
      TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: true) }

      post "/api/v1/rewards/otp", params: { phone: phone }.to_json, headers: json_headers

      expect(response).to have_http_status(:accepted)
      expect(SmsTestProvider.outbox.sole.body).to match(/sign-in code is \d{6}/)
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
      expect(reply.body).to include(MemberSupportContact.reach, "Reply STOP", "Msg & data rates may apply")
      expect(reply.body).to be_ascii_only
      expect(account.reload.sms_marketing_opt_in).to be(true)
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
