require "rails_helper"

# Texted sign-in codes (OTP_DELIVERY_MODE=sms). The provider is SmsTestProvider (SMS_PROVIDER=test),
# which records texts in memory: no real SMS is ever sent from a spec.
RSpec.describe "Rewards SMS sign-in", type: :request do
  let(:phone) { demo_phone(11) }
  let(:adult_dob) { "1990-06-15" }
  let(:sms_env) do
    { "OTP_DELIVERY_MODE" => "sms", "SMS_SIGN_IN_ENABLED" => "1", "SMS_PROVIDER" => "test", "PLATFORM_MODE" => nil,
      "SANDBOX_OTP_ALLOWLIST" => nil, "SMS_DAILY_SEND_CAP" => nil, "OTP_PHONE_COUNTRY_CODES" => nil,
      "OTP_PHONE_DAILY_SEND_LIMIT" => nil,
      "MEMBER_EMAIL_SIGNIN_ALLOWLIST" => "member@example.test", "EMAIL_DELIVERY_MODE" => nil }
  end

  before do
    stub_env(sms_env)
    TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: true) }
    capture_email_codes!
  end

  def post_json(path, payload, headers = {})
    post path, params: payload.to_json, headers: json_headers(headers)
  end

  def texted_code
    SmsTestProvider.outbox.last&.body&.[](/\b(\d{6})\b/, 1)
  end

  def active_member!(target = phone)
    post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: target)
    expect(response).to have_http_status(:accepted)
    post_json "/api/v1/rewards/otp/verify", { phone: target, code: texted_code }
    expect(response).to have_http_status(:ok)
    ConsumerAccount.find_by!(phone_e164: target)
  end

  it "texts the code once, keeps it out of every response, and records the send without the number" do
    post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)

    expect(response).to have_http_status(:accepted)
    expect(response.parsed_body).not_to have_key("sandbox_otp")
    text = SmsTestProvider.outbox.sole
    expect(text.to).to eq(phone)
    expect(text.body).to match(/\AYour Current Guam Rewards signup code is \d{6}\. It expires in 10 minutes\. Don't share it\.\z/)
    expect(text.body.length).to be <= 160
    expect(text.body).to be_ascii_only
    expect(response.body).not_to include(texted_code)

    challenge = ConsumerOtpChallenge.sole
    expect(challenge.delivery_mode).to eq("sms")
    expect(SmsDelivery.sole).to have_attributes(purpose: "otp", status: "sent", idempotency_key: "otp:#{challenge.id}",
                                                consumer_otp_challenge_id: challenge.id, phone_last_four: phone[-4..])

    post_json "/api/v1/rewards/otp/verify", { phone: phone, code: texted_code }
    expect(response).to have_http_status(:ok)
  end

  it "never texts a code twice when its delivery job runs again (a worker restart)" do
    post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)
    challenge = ConsumerOtpChallenge.sole
    code = texted_code

    ConsumerOtpDeliveryJob.perform_now(challenge.id, ConsumerOtpDeliveryJob.seal(code))

    expect(SmsTestProvider.outbox.size).to eq(1)
    expect(SmsDelivery.count).to eq(1)
    expect(challenge.reload.usable?).to be(true)
  end

  it "makes the code unusable when the provider refuses it" do
    SmsTestProvider.fail_next = "http_500"

    post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)

    expect(response).to have_http_status(:accepted)
    expect(ConsumerOtpChallenge.sole.delivery_failed_at).to be_present
    expect(SmsDelivery.sole).to have_attributes(status: "failed", error_code: "http_500")
  end

  describe "while texting is off (SMS_SIGN_IN_ENABLED unset, or no credentials)" do
    it "answers phone codes with 503 and writes nothing, and email sign-in still works" do
      [ { "SMS_SIGN_IN_ENABLED" => nil }, { "SMS_SIGN_IN_ENABLED" => "1", "SMS_PROVIDER" => "clicksend",
                                            "CLICKSEND_USERNAME" => nil, "CLICKSEND_API_KEY" => nil } ].each do |off|
        stub_env(off)

        post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)
        expect(response).to have_http_status(:service_unavailable)
        expect(response.parsed_body["code"]).to eq("otp_delivery_unavailable")

        post_json "/api/v1/rewards/otp", { phone: phone }
        expect(response).to have_http_status(:service_unavailable)
      end
      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
      expect(SmsDelivery.count).to eq(0)

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob).except(:phone).merge(email: "member@example.test")
      expect(response).to have_http_status(:accepted)
      expect(last_email_code).to match(/\A\d{6}\z/)
    end
  end

  describe "served countries (OTP_PHONE_COUNTRY_CODES, default +1)" do
    it "refuses a number outside +1 before writing anything, on signup and sign-in" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: "+447700900123")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("phone_country_not_supported")

      post_json "/api/v1/rewards/otp", { phone: "+447700900123" }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("phone_country_not_supported")

      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
      expect(SmsTestProvider.outbox).to be_empty
    end

    it "accepts any +1 number by default and can be narrowed to Guam" do
      post_json "/api/v1/rewards/otp", { phone: "+1212555#{"0123"}" }
      expect(response).to have_http_status(:accepted)

      stub_env("OTP_PHONE_COUNTRY_CODES" => "1671")
      post_json "/api/v1/rewards/otp", { phone: "+1212555#{"0124"}" }
      expect(response.parsed_body["code"]).to eq("phone_country_not_supported")
      post_json "/api/v1/rewards/otp", { phone: demo_phone(12) }
      expect(response).to have_http_status(:accepted)
    end

    it "falls back to +1 when the setting holds nothing usable" do
      expect(ConsumerPhone.allowed_country_codes(env: { "OTP_PHONE_COUNTRY_CODES" => "uk, +x" })).to eq(%w[1])
      expect(ConsumerPhone.allowed_country_codes(env: { "OTP_PHONE_COUNTRY_CODES" => "+1671, 1670" })).to eq(%w[1671 1670])
      expect(ConsumerPhone.country_allowed?("+447700900123", env: {})).to be(false)
    end
  end

  describe "a number that texted STOP" do
    before { SmsOptOut.record!(phone, keyword: "STOP", at: Time.current) }

    it "gets sms_opted_out on signup and sign-in, before anything is written" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)
      expect(response.parsed_body["code"]).to eq("sms_opted_out")
      post_json "/api/v1/rewards/otp", { phone: phone }
      expect(response.parsed_body["code"]).to eq("sms_opted_out")

      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
    end

    it "is re-checked under the lock: a STOP that lands after the first check still wins" do
      SmsOptOut.delete_all
      # First answer (the early check) says not stopped; the second, under the lock, says stopped.
      allow(SmsOptOut).to receive(:opted_out?).and_return(false, true)

      post_json "/api/v1/rewards/otp", { phone: phone }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("sms_opted_out")

      allow(SmsOptOut).to receive(:opted_out?).and_return(false, true)
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)
      expect(response.parsed_body["code"]).to eq("sms_opted_out")

      expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
      expect(SmsTestProvider.outbox).to be_empty
    end
  end

  describe "while texting is off, every phone code answers 503 as before" do
    before { stub_env("SMS_SIGN_IN_ENABLED" => nil) }

    it "for a number that texted STOP" do
      SmsOptOut.record!(phone, keyword: "STOP", at: Time.current)

      post_json "/api/v1/rewards/otp", { phone: phone }
      expect(response).to have_http_status(:service_unavailable)
      expect(response.parsed_body["code"]).to eq("otp_delivery_unavailable")
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)
      expect(response.parsed_body["code"]).to eq("otp_delivery_unavailable")
    end

    it "for a number outside the served countries" do
      post_json "/api/v1/rewards/otp", { phone: "+44770090#{"0123"}" }
      expect(response).to have_http_status(:service_unavailable)
      expect(response.parsed_body["code"]).to eq("otp_delivery_unavailable")
    end
  end

  describe "send limits" do
    it "limits one number to 3 codes in 15 minutes and 10 in a day" do
      active_member! # its signup code is the day's first
      SmsTestProvider.reset!
      start = 16.minutes.from_now

      statuses = []
      4.times do |window|
        travel_to(start + (window * 16).minutes) do
          3.times do
            post_json "/api/v1/rewards/otp", { phone: phone }
            statuses << response.status
          end
          post_json "/api/v1/rewards/otp", { phone: phone } if window.zero?
          statuses << response.status if window.zero?
        end
      end

      # Each window: three sent, a fourth refused. The day allows 10 in all, the signup code included.
      expect(statuses.first(4)).to eq([ 202, 202, 202, 429 ])
      expect(statuses.count(202)).to eq(ConsumerPhoneGuard::SMS_DAILY_SEND_LIMIT - 1)
      expect(statuses.last).to eq(429)
      expect(response.parsed_body["code"]).to eq("otp_rate_limited")

      travel_to(start + 1.day + 5.minutes) do
        post_json "/api/v1/rewards/otp", { phone: phone }
        expect(response).to have_http_status(:accepted)
      end
    end

    it "takes the per-number daily cap from OTP_PHONE_DAILY_SEND_LIMIT" do
      stub_env("OTP_PHONE_DAILY_SEND_LIMIT" => "4")
      active_member! # 1
      start = 16.minutes.from_now

      travel_to(start) { 3.times { post_json "/api/v1/rewards/otp", { phone: phone } } } # 4
      expect(response).to have_http_status(:accepted)
      travel_to(start + 16.minutes) { post_json "/api/v1/rewards/otp", { phone: phone } }
      expect(response).to have_http_status(:too_many_requests)

      expect(ConsumerPhoneGuard.daily_send_limit(env: sms_env.merge("OTP_PHONE_DAILY_SEND_LIMIT" => "lots"))).to eq(10)
      expect(ConsumerPhoneGuard.daily_send_limit(env: sms_env.merge("OTP_PHONE_DAILY_SEND_LIMIT" => "500"))).to eq(50)
    end

    it "does not add the daily cap in sandbox mode" do
      expect(ConsumerOtpDelivery).to receive(:mode).and_return("sandbox")
      expect(ConsumerPhoneGuard.daily_send_limit).to be_nil
    end

    context "per connection (Rack::Attack)" do
      around do |example|
        original_store = Rack::Attack.cache.store
        Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
        example.run
      ensure
        Rack::Attack.cache.store = original_store
      end

      it "caps codes asked for from one IP in a day (REWARDS_CODE_SENDS_PER_IP_PER_DAY)" do
        stub_const("Rack::Attack::REWARDS_CODE_SENDS_PER_IP_PER_DAY", 3)
        ip = { "REMOTE_ADDR" => "203.0.113.42" }

        3.times do |i|
          post_json "/api/v1/rewards/otp", { phone: demo_phone(50 + i) }, ip
          expect(response).to have_http_status(:accepted)
        end
        post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: demo_phone(60)), ip

        expect(response).to have_http_status(:too_many_requests)
        expect(response.headers["Retry-After"]).to eq(1.day.to_i.to_s)
      end

      it "limits code requests from one IP across different numbers" do
        limit = Rack::Attack::REWARDS_THROTTLES.fetch("rewards/otp/ip").last
        ip = { "REMOTE_ADDR" => "203.0.113.41" }

        limit.times do |i|
          post_json "/api/v1/rewards/otp", { phone: demo_phone(20 + i) }, ip
          expect(response).to have_http_status(:accepted)
        end
        post_json "/api/v1/rewards/otp", { phone: demo_phone(40) }, ip

        expect(response).to have_http_status(:too_many_requests)
        expect(response.parsed_body["code"]).to eq("rate_limited")
      end
    end

    it "stops every text at SMS_DAILY_SEND_CAP: phone codes answer 503, email still works" do
      stub_env("SMS_DAILY_SEND_CAP" => "2")
      2.times do |i|
        SmsDelivery.create!(purpose: "otp", idempotency_key: "otp:spec-#{i}", provider: "test", phone_digest: "d#{i}",
                            phone_last_four: "0000", status: "sent")
      end

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)

      expect(response).to have_http_status(:service_unavailable)
      expect(consumer_row_counts[:challenges]).to eq(0)
      expect(SmsTestProvider.outbox).to be_empty

      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob).except(:phone).merge(email: "member@example.test")
      expect(response).to have_http_status(:accepted)
    end

    it "refuses a code queued before the cap was reached, so it is never usable" do
      ConsumerOtpDeliveryJob.queue_adapter = :test
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)
      job = ConsumerOtpDeliveryJob.queue_adapter.enqueued_jobs.sole
      stub_env("SMS_DAILY_SEND_CAP" => "1")
      SmsDelivery.create!(purpose: "otp", idempotency_key: "otp:other", provider: "test", phone_digest: "d",
                          phone_last_four: "0000", status: "sent")

      ConsumerOtpDeliveryJob.perform_now(*ActiveJob::Arguments.deserialize(job[:args]))

      expect(SmsTestProvider.outbox).to be_empty
      expect(ConsumerOtpChallenge.sole.delivery_failed_at).to be_present
    end
  end

  it "keeps the number and the code out of the logs" do
    log = capture_rails_log do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: phone)
    end

    expect(log).not_to include(phone)
    expect(log).not_to include(phone[2..])
    expect(log).not_to include(texted_code)
    expect(log).to include("•••-•••-#{phone[-4..]}")
  end
end
