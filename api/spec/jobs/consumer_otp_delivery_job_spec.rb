require "rails_helper"

RSpec.describe ConsumerOtpDeliveryJob do
  let(:phone) { demo_phone(1) }
  let(:code) { "246810" }

  let!(:challenge) do
    now = Time.current
    account = ConsumerAccount.create!(
      phone_e164: phone, age_verified_at: now, exclusion_attested_at: now, residency_attested_at: now
    )
    account.consumer_otp_challenges.create!(
      phone_e164: phone, purpose: "sign_in", delivery_mode: "sms",
      code_hash: ConsumerOtpChallenge.digest_code(code), expires_at: now + ConsumerOtpChallenge::TTL
    )
  end

  before do
    stub_env("PLATFORM_MODE" => "production", "OTP_DELIVERY_MODE" => "sms", "SANDBOX_OTP_ALLOWLIST" => nil)
  end

  it "sends the code and leaves the challenge usable on success" do
    sent = []
    ConsumerOtpDelivery.sms_adapter = ->(phone_e164:, code:) { sent << [ phone_e164, code ] }

    described_class.perform_now(challenge.id, described_class.seal(code))

    expect(sent).to eq([ [ phone, code ] ])
    expect(challenge.reload).to be_usable
  end

  it "marks the code failed when the seal has expired, without sending" do
    sent = []
    ConsumerOtpDelivery.sms_adapter = ->(phone_e164:, code:) { sent << code }
    sealed = described_class.seal(code)

    travel(ConsumerOtpChallenge::TTL + 1.minute) { described_class.perform_now(challenge.id, sealed) }

    expect(sent).to be_empty
    expect(challenge.reload.delivery_failed_at).to be_present
    expect(challenge.consumed_at).to be_present
    expect(challenge.verified_at).to be_nil
  end

  it "marks the code failed for a tampered seal" do
    described_class.perform_now(challenge.id, "not-a-sealed-code")

    expect(challenge.reload.delivery_failed_at).to be_present
  end

  it "swallows an unexpected error, logs only its class, marks the code failed and never retries" do
    calls = 0
    ConsumerOtpDelivery.sms_adapter = lambda do |phone_e164:, code:|
      calls += 1
      raise ArgumentError, "provider echoed #{phone_e164} and #{code}"
    end

    log = capture_rails_log do
      expect { described_class.perform_now(challenge.id, described_class.seal(code)) }.not_to raise_error
    end

    expect(calls).to eq(1)
    expect(challenge.reload).not_to be_usable
    expect(challenge.delivery_failed_at).to be_present
    expect(log).to include("[ConsumerOtpDeliveryJob] Delivery failed: ArgumentError")
    expect(log).not_to include(phone)
    expect(log).not_to include(code)
  end

  it "never logs its arguments when enqueued and performed" do
    ConsumerOtpDelivery.sms_adapter = ->(phone_e164:, code:) { true }
    sealed = described_class.seal(code)

    log = capture_rails_log { described_class.perform_later(challenge.id, sealed) }

    expect(log).to include("ConsumerOtpDeliveryJob")
    expect(log).not_to include(sealed)
    expect(log).not_to include(sealed[0, 24])
    expect(log).not_to include(code)
    expect(log).not_to include(phone)
  end

  it "does not touch a code that was already verified" do
    challenge.update!(consumed_at: Time.current, verified_at: Time.current)

    described_class.perform_now(challenge.id, "not-a-sealed-code")

    expect(challenge.reload.delivery_failed_at).to be_nil
  end
end
