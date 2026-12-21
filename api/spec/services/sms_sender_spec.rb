require "rails_helper"

RSpec.describe SmsSender do
  let(:phone) { demo_phone(42) }
  let(:env) { { "SMS_SIGN_IN_ENABLED" => "1", "SMS_PROVIDER" => "test" } }

  def deliver(key: "otp:1", to: phone, env: self.env, body: "Your code is 123456.")
    described_class.deliver(purpose: "otp", idempotency_key: key, phone_e164: to, body: body, challenge_id: 1, env: env)
  end

  describe SmsSignIn do
    it "is off unless SMS_SIGN_IN_ENABLED is on and the provider is configured" do
      expect(SmsSignIn.provider(env: {})).to be_nil
      expect(SmsSignIn.provider(env: { "SMS_SIGN_IN_ENABLED" => "0", "CLICKSEND_USERNAME" => "u", "CLICKSEND_API_KEY" => "k" })).to be_nil
      expect(SmsSignIn.provider(env: { "SMS_SIGN_IN_ENABLED" => "1" })).to be_nil
      expect(SmsSignIn.provider(env: { "SMS_SIGN_IN_ENABLED" => "1", "SMS_PROVIDER" => "carrier-pigeon" })).to be_nil
      expect(SmsSignIn.provider(env: { "SMS_SIGN_IN_ENABLED" => "true", "CLICKSEND_USERNAME" => "u", "CLICKSEND_API_KEY" => "k" }))
        .to be_a(ClicksendClient)
    end

    it "refuses the test provider outside development and test" do
      expect(SmsSignIn.provider(env: env)).to be_a(SmsTestProvider)
      expect(SmsSignIn.provider(env: env.merge("PLATFORM_MODE" => "preview"))).to be_nil
      expect(SmsSignIn.provider(env: env.merge("PLATFORM_MODE" => "production"))).to be_nil
    end

    it "reads the daily cap, failing closed on a bad value" do
      expect(SmsSignIn.daily_cap(env: {})).to eq(SmsSignIn::DEFAULT_DAILY_CAP)
      expect(SmsSignIn.daily_cap(env: { "SMS_DAILY_SEND_CAP" => "25" })).to eq(25)
      expect { SmsSignIn.daily_cap(env: { "SMS_DAILY_SEND_CAP" => "0" }) }.to raise_error(ConsumerOtpDelivery::ConfigurationError)
      expect { SmsSignIn.daily_cap(env: { "SMS_DAILY_SEND_CAP" => "lots" }) }.to raise_error(ConsumerOtpDelivery::ConfigurationError)
    end
  end

  it "sends once, recording the provider's message id and only a digest and last four of the number" do
    result = deliver

    expect(result).to include(delivered: true, status: "sent")
    expect(SmsTestProvider.outbox.sole).to have_attributes(to: phone, reference: "otp:1")
    row = SmsDelivery.sole
    expect(row).to have_attributes(purpose: "otp", status: "sent", provider: "test", phone_last_four: phone[-4..],
                                   phone_digest: ConsumerPhone.digest(phone), provider_message_id: result[:message_id],
                                   consumer_otp_challenge_id: 1)
    expect(row.attributes.values.map(&:to_s)).not_to include(phone)
  end

  it "never sends the same key twice" do
    deliver
    second = deliver

    expect(second).to include(delivered: true, status: "duplicate")
    expect(SmsTestProvider.outbox.size).to eq(1)
    expect(SmsDelivery.count).to eq(1)
  end

  describe "a second run for the same key" do
    it "reports an earlier send as delivered even when the cap is now reached or texting is off" do
      capped = env.merge("SMS_DAILY_SEND_CAP" => "1")
      deliver(env: capped)

      expect(deliver(env: capped)).to include(delivered: true, status: "duplicate")
      expect(deliver(env: {})).to include(delivered: true, status: "duplicate")
      expect(SmsTestProvider.outbox.size).to eq(1)
    end

    it "reports an earlier recorded failure as not delivered, and sends nothing" do
      SmsTestProvider.fail_next = "http_500"
      deliver

      expect(deliver).to include(delivered: false, status: "duplicate")
      expect(SmsTestProvider.outbox).to be_empty
    end

    it "treats a claim still in progress as delivered (never a second send)" do
      SmsDelivery.create!(purpose: "otp", idempotency_key: "otp:1", provider: "test", phone_digest: "d",
                          phone_last_four: "0000", status: "sending")

      expect(deliver).to include(delivered: true, status: "duplicate")
      expect(SmsTestProvider.outbox).to be_empty
    end
  end

  it "refuses a sign-in code to a number that texted STOP, but still sends keyword replies" do
    SmsOptOut.record!(phone, keyword: "STOP", at: Time.current)

    expect(deliver).to include(delivered: false, status: "opted_out")
    reply = described_class.deliver(purpose: "keyword_reply", idempotency_key: "reply:1", phone_e164: phone,
                                    body: "Unsubscribed.", env: env)
    expect(reply).to include(delivered: true)
    expect(SmsTestProvider.outbox.map(&:body)).to eq([ "Unsubscribed." ])
  end

  describe "keyword replies (STOP, HELP, START), which carriers require" do
    def reply(to: phone, env: self.env, key: "reply:1")
      described_class.deliver(purpose: "keyword_reply", idempotency_key: key, phone_e164: to, body: "Help text.", env: env)
    end

    it "are sent past the daily cap" do
      capped = env.merge("SMS_DAILY_SEND_CAP" => "1")
      deliver(env: capped)
      expect(deliver(key: "otp:2", env: capped)).to include(delivered: false, status: "daily_cap_reached")

      expect(reply(env: capped)).to include(delivered: true, status: "sent")
    end

    it "are sent to a number outside a narrowed OTP_PHONE_COUNTRY_CODES" do
      mainland = "+1212555#{"0142"}"
      guam_only = env.merge("OTP_PHONE_COUNTRY_CODES" => "1671")
      expect(deliver(to: mainland, env: guam_only)).to include(delivered: false, status: "unsupported_destination")

      expect(reply(to: mainland, env: guam_only)).to include(delivered: true, status: "sent")
      expect(SmsTestProvider.outbox.map(&:to)).to eq([ mainland ])
    end

    it "don't take the number's lock; sign-in codes check the opt-out and claim under it" do
      allow(ConsumerAuthLock).to receive(:for_phone).and_call_original

      reply
      expect(ConsumerAuthLock).not_to have_received(:for_phone)

      deliver
      expect(ConsumerAuthLock).to have_received(:for_phone).with(phone, now: anything).once
    end
  end

  it "re-checks the opt-out under the lock, so a STOP recorded just before the claim wins" do
    allow(ConsumerAuthLock).to receive(:for_phone).and_wrap_original do |original, *args, **kwargs, &block|
      SmsOptOut.record!(phone, keyword: "STOP", at: Time.current) # lands while the job waits for the lock
      original.call(*args, **kwargs, &block)
    end

    expect(deliver).to include(delivered: false, status: "opted_out")
    expect(SmsDelivery.count).to eq(0)
    expect(SmsTestProvider.outbox).to be_empty
  end

  it "reports a run that claimed the key while this one waited for the lock, before the STOP and cap checks" do
    capped = env.merge("SMS_DAILY_SEND_CAP" => "1")
    allow(ConsumerAuthLock).to receive(:for_phone).and_wrap_original do |original, *args, **kwargs, &block|
      # Both land while this run waits: the first run texts the code, then the number texts STOP.
      SmsDelivery.create!(purpose: "otp", idempotency_key: "otp:1", provider: "test", phone_digest: "d",
                          phone_last_four: "0000", status: "sent", provider_message_id: "first-run")
      SmsOptOut.record!(phone, keyword: "STOP", at: Time.current)
      original.call(*args, **kwargs, &block)
    end

    expect(deliver(env: capped)).to eq(delivered: true, status: "duplicate", message_id: "first-run")
    expect(SmsDelivery.count).to eq(1)
    expect(SmsTestProvider.outbox).to be_empty
  end

  it "records a provider refusal as failed" do
    SmsTestProvider.fail_next = "http_500"

    expect(deliver).to include(delivered: false, status: "http_500")
    expect(SmsDelivery.sole).to have_attributes(status: "failed", error_code: "http_500")
  end

  it "raises when texting is off, so the caller fails closed" do
    expect { deliver(env: {}) }.to raise_error(ConsumerOtpDelivery::DeliveryUnavailable)
    expect(SmsDelivery.count).to eq(0)
  end

  it "only texts +1 numbers" do
    expect(deliver(to: "+447700900123")).to include(delivered: false, status: "unsupported_destination")
    expect(SmsTestProvider.outbox).to be_empty
    expect(SmsDelivery.count).to eq(0)
  end

  it "stops at the daily cap (texts in the last 24 hours)" do
    capped = env.merge("SMS_DAILY_SEND_CAP" => "2")
    deliver(key: "otp:1", env: capped)
    deliver(key: "otp:2", env: capped)

    expect(deliver(key: "otp:3", env: capped)).to include(delivered: false, status: "daily_cap_reached")
    expect(SmsTestProvider.outbox.size).to eq(2)

    SmsDelivery.update_all(created_at: 25.hours.ago)
    expect(deliver(key: "otp:3", env: capped)).to include(delivered: true)
  end

  it "logs only the last four digits and a status, never the number or the text" do
    log = capture_rails_log { deliver(body: "Your code is 987654.") }

    expect(log).to include("[SmsSender] otp to •••-•••-#{phone[-4..]}: sent")
    expect(log).not_to include(phone)
    expect(log).not_to include(phone[1..])
    expect(log).not_to include("987654")
  end
end
