require "rails_helper"

# No unauthenticated response may show that an account exists or is paused, by phone or by email:
# unknown, active and paused contacts get the same status and body from /otp, /signup and a wrong
# /otp/verify. Only a correct code may learn the account is paused.
RSpec.describe "Rewards sign-in: no account enumeration", type: :request do
  before do
    stub_env(
      "OTP_DELIVERY_MODE" => "sandbox",
      "SANDBOX_OTP_ALLOWLIST" => "#{demo_phone(1)} #{demo_phone(2)} #{demo_phone(3)}",
      "MEMBER_EMAIL_SIGNIN_ALLOWLIST" => "unknown@example.test active@example.test paused@example.test",
      "PLATFORM_MODE" => nil,
      "EMAIL_DELIVERY_MODE" => nil
    )
    capture_sandbox_otps!
    capture_email_codes!
  end

  def post_json(path, payload)
    post path, params: payload.to_json, headers: json_headers
  end

  # Status and body, without the local-only inline code (never sent by a deployed API; see below).
  def answer
    [ response.status, response.parsed_body.except("sandbox_otp") ]
  end

  def pause!(account)
    account.update_columns(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec pause")
  end

  def contacts_for(channel)
    if channel == "phone"
      active = create_active_member!(demo_phone(2))
      pause!(create_active_member!(demo_phone(3)))
      [ { phone: demo_phone(1) }, { phone: demo_phone(2) }, { phone: demo_phone(3) }, active ]
    else
      active = create_active_member!(demo_phone(2)).tap { |a| a.update!(email: "active@example.test", email_verified_at: Time.current) }
      paused = create_active_member!(demo_phone(3)).tap { |a| a.update!(email: "paused@example.test", email_verified_at: Time.current) }
      pause!(paused)
      [ { email: "unknown@example.test" }, { email: "active@example.test" }, { email: "paused@example.test" }, active ]
    end
  end

  %w[phone email].each do |channel|
    context "by #{channel}" do
      it "answers /otp, /signup and a wrong code the same for unknown, active and paused" do
        unknown, active, paused, = contacts_for(channel)

        requests = [ unknown, active, paused ].map do |contact|
          post_json "/api/v1/rewards/otp", contact
          answer
        end
        expect(requests.uniq.size).to eq(1)
        expect(requests.first.first).to eq(202)

        signups = [ unknown, active, paused ].map do |contact|
          post_json "/api/v1/rewards/signup", signup_payload(birth_date: "1990-06-15").except(:phone).merge(contact)
          answer
        end
        expect(signups.uniq.size).to eq(1)
        expect(signups.first.first).to eq(202)

        verifies = [ unknown, active, paused ].map do |contact|
          post_json "/api/v1/rewards/otp/verify", contact.merge(code: "000000")
          answer
        end
        expect(verifies.uniq.size).to eq(1)
        expect(verifies.first).to eq([ 422, { "error" => "otp_invalid", "code" => "otp_invalid",
                                              "message" => ConsumerAuthError.new(:otp_invalid).message } ])
      end

      it "sends a paused account nothing" do
        _unknown, _active, paused, = contacts_for(channel)
        sandbox_outbox.clear
        email_outbox.clear

        post_json "/api/v1/rewards/otp", paused
        post_json "/api/v1/rewards/signup", signup_payload(birth_date: "1990-06-15").except(:phone).merge(paused)
        expect(sandbox_outbox + email_outbox).to be_empty
        expect(ConsumerOtpChallenge.count).to eq(0)
      end

      it "says the account is paused only after a correct code, and signs nothing in" do
        _unknown, active_contact, _paused, active = contacts_for(channel)
        post_json "/api/v1/rewards/otp", active_contact
        code = channel == "phone" ? response.parsed_body["sandbox_otp"] : last_email_code
        # Staff pause it while the code is in flight (pausing deletes codes; this is the backstop).
        pause!(active)

        post_json "/api/v1/rewards/otp/verify", active_contact.merge(code: code)
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body).to include("code" => "account_suspended", "message" => "This account is paused. Contact Current Guam at info@ambrosguam.com.")
        expect(ConsumerSession.count).to eq(0)
      end
    end
  end

  it "never returns the code inline from a deployed (enforced) API" do
    expect(ConsumerOtpDelivery.inline_code_allowed?(env: { "OTP_DELIVERY_MODE" => "sandbox" })).to be(true)
    expect(ConsumerOtpDelivery.inline_code_allowed?(env: { "OTP_DELIVERY_MODE" => "sandbox", "PLATFORM_MODE" => "preview",
                                                           "PLATFORM_MODE_ENFORCE" => "true" })).to be(false)
  end
end
