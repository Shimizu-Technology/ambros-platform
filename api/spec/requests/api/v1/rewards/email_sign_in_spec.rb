require "rails_helper"

# Email sign-in and join for Rewards members: the same protections as phone codes (Turnstile,
# per-address and per-IP limits, TTL, wrong-code lockout, no account enumeration, 21+ at join), the
# sandbox allowlist, and what an email-only account can and can't do. Synthetic addresses only.
RSpec.describe "Rewards email sign-in", type: :request do
  before { stub_env("CURRENT_REWARDS_API_ENABLED" => "true") }

  let(:address) { "member@example.test" }
  let(:adult_dob) { "1990-06-15" }

  before do
    stub_env(
      "OTP_DELIVERY_MODE" => "sandbox",
      "SANDBOX_OTP_ALLOWLIST" => "#{demo_phone(1)}, #{demo_phone(2)}",
      "MEMBER_EMAIL_SIGNIN_ALLOWLIST" => "member@example.test, Other@Example.test other2@example.test",
      "MEMBER_EMAIL_FROM" => "Current Guam <codes@example.test>",
      "PLATFORM_MODE" => nil,
      "EMAIL_DELIVERY_MODE" => nil
    )
    capture_sandbox_otps!
    capture_email_codes!
  end

  def post_json(path, payload)
    post path, params: payload.to_json, headers: json_headers
  end

  def email_signup(**overrides)
    payload = signup_payload(birth_date: adult_dob, **overrides).except(:phone)
    post_json "/api/v1/rewards/signup", { email: address }.merge(payload)
  end

  def request_email_code(target = address)
    post_json "/api/v1/rewards/otp", { email: target }
  end

  def verify_email(code, target = address)
    post_json "/api/v1/rewards/otp/verify", { email: target, code: code }
  end

  def active_email_member!(email = address)
    email_signup(email: email)
    verify_email(last_email_code, email)
    expect(response).to have_http_status(:ok)
    ConsumerAccount.find_by!(email_digest: ConsumerEmail.digest(email))
  end

  describe "joining by email" do
    it "creates an email-only pending account and emails the code from MEMBER_EMAIL_FROM, never in the response" do
      email_signup(email: "  Member@Example.TEST ")

      expect(response).to have_http_status(:accepted)
      body = response.parsed_body
      expect(body).to include("status" => "otp_sent", "message" => "If this email can get a code, we sent one. It expires in 10 minutes.")
      expect(body).not_to have_key("sandbox_otp")

      account = ConsumerAccount.sole
      expect(account).to have_attributes(status: "pending_verification", phone_e164: nil, email: address,
                                         email_verified_at: nil, email_marketing_opt_in: false)
      expect(ConsumerOtpChallenge.sole).to have_attributes(channel: "email", phone_e164: nil, delivery_mode: "email",
                                                           email_digest: ConsumerEmail.digest(address), purpose: "signup")

      expect(sandbox_outbox).to be_empty
      expect(email_outbox.size).to eq(1)
      mail = email_outbox.first
      expect(mail).to include(from: "Current Guam <codes@example.test>", to: [ address ])
      expect(mail[:subject]).to eq("#{last_email_code} is your Current Guam code")
      expect(mail[:text]).to include("expires in 10 minutes")
      expect(mail[:text]).not_to match(%r{https?://})
    end

    it "activates on the code and marks the address verified, which is not marketing consent" do
      email_signup
      verify_email(last_email_code)

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["consumer"]).to include("phone_masked" => nil, "email" => address, "email_verified" => true,
                                                          "email_marketing_opt_in" => false)
      account = ConsumerAccount.sole
      expect(account).to have_attributes(status: "active", phone_verified_at: nil)
      expect(account.email_verified_at).to be_present
      expect(MarketingEligibility.check(account, "email").reason).to eq(:not_opted_in)
      expect(ConsentEvent.count).to eq(0)
    end

    it "records the email marketing box once the code is entered, with its words" do
      email_signup(email_marketing_opt_in: true)
      verify_email(last_email_code)

      account = ConsumerAccount.sole
      expect(account.email_marketing_opt_in).to be(true)
      expect(ConsentEvent.sole).to have_attributes(channel: "email", action: "opt_in", source: "signup")
    end

    it "checks 21+ first: under 21 writes nothing and sends nothing" do
      email_signup(birth_date: "2010-01-01")

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("age_requirement_not_met")
      expect(ConsumerAccount.count + ConsumerOtpChallenge.count + ConsumerEmailGuard.count).to eq(0)
      expect(email_outbox).to be_empty
    end

    it "needs the eligibility and residency statements" do
      email_signup(exclusion_attested: false)

      expect(response).to have_http_status(:unprocessable_content)
      expect(ConsumerAccount.count + ConsumerEmailGuard.count).to eq(0)
    end

    it "refuses the marketing-text box, since there is no number to text" do
      email_signup(sms_marketing_opt_in: true)

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("phone_required")
      expect(ConsumerAccount.count).to eq(0)
    end

    it "refuses an address that isn't one" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob).except(:phone).merge(email: "not-an-address")

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("invalid_sign_in_email")
    end

    it "keeps a phone join's optional email a contact address, not the sign-in" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: demo_phone(1), email: address)
      post_json "/api/v1/rewards/otp/verify", { phone: demo_phone(1), code: response.parsed_body["sandbox_otp"] }
      expect(response).to have_http_status(:ok)
      expect(email_outbox).to be_empty

      # Unconfirmed, so it can't be used to sign in: the request is accepted and nothing is sent.
      request_email_code
      expect(response).to have_http_status(:accepted)
      expect(email_outbox).to be_empty
      expect(ConsumerOtpChallenge.where(channel: "email")).to be_empty
    end
  end

  describe "no account enumeration" do
    it "answers a sign-in request the same whether or not the address has an account" do
      active_email_member!
      email_outbox.clear

      request_email_code(address)
      known = [ response.status, response.parsed_body ]
      request_email_code("other@example.test")
      unknown = [ response.status, response.parsed_body ]

      expect(known).to eq(unknown)
      expect(known.first).to eq(202)
      expect(email_outbox.map { |mail| mail[:to] }).to eq([ [ address ] ])
      expect(ConsumerAccount.count).to eq(1)
    end

    it "answers a join for a member's address like a new join, and only sends a sign-in code" do
      member = active_email_member!
      email_outbox.clear

      email_signup(email_marketing_opt_in: true)
      existing = [ response.status, response.parsed_body ]
      email_signup(email: "other@example.test")
      fresh = [ response.status, response.parsed_body ]

      expect(existing).to eq(fresh)
      expect(member.reload.email_marketing_opt_in).to be(false)
      expect(ConsumerOtpChallenge.where(consumer_account_id: member.id).order(:id).last.purpose).to eq("sign_in")
    end

    it "locks an unknown address after wrong codes exactly like a known one" do
      active_email_member!
      [ address, "other@example.test" ].each do |target|
        5.times { verify_email("000000", target) }
        expect(response).to have_http_status(:too_many_requests)
        expect(response.parsed_body["code"]).to eq("otp_locked")
      end
    end
  end

  describe "signing in" do
    it "emails an active member a sign-in code that signs them in" do
      account = active_email_member!
      email_outbox.clear

      request_email_code
      expect(email_outbox.size).to eq(1)
      expect(ConsumerOtpChallenge.where(consumer_account_id: account.id).order(:id).last.purpose).to eq("sign_in")

      verify_email(last_email_code)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("consumer", "public_reference")).to eq(account.public_reference)
      expect(response.parsed_body.dig("session", "access_token")).to be_present
    end

    it "lets a phone member with a confirmed email sign in by email" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: demo_phone(2))
      post_json "/api/v1/rewards/otp/verify", { phone: demo_phone(2), code: response.parsed_body["sandbox_otp"] }
      account = ConsumerAccount.sole
      account.update!(email: address, email_verified_at: Time.current)

      request_email_code
      verify_email(last_email_code)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("consumer", "public_reference")).to eq(account.public_reference)
    end

    it "never takes a texted code on the email path, or the other way round" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: demo_phone(2))
      phone_code = response.parsed_body["sandbox_otp"]
      post_json "/api/v1/rewards/otp/verify", { phone: demo_phone(2), code: phone_code }
      ConsumerAccount.sole.update!(email: address, email_verified_at: Time.current)

      post_json "/api/v1/rewards/otp", { phone: demo_phone(2) }
      texted = response.parsed_body["sandbox_otp"]
      verify_email(texted)
      expect(response.parsed_body["code"]).to eq("otp_invalid")

      request_email_code
      post_json "/api/v1/rewards/otp/verify", { phone: demo_phone(2), code: last_email_code }
      expect(response.parsed_body["code"]).to eq("otp_invalid")
    end

    it "refuses a code after 10 minutes" do
      active_email_member!
      request_email_code
      code = last_email_code

      travel 10.minutes + 1.second do
        verify_email(code)
      end
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("otp_invalid")
    end

    it "locks the address after 5 wrong codes, even for the right code, until the lockout ends" do
      active_email_member!
      request_email_code
      code = last_email_code
      wrong = code == "111111" ? "222222" : "111111"

      4.times { verify_email(wrong) }
      expect(response.parsed_body["code"]).to eq("otp_invalid")
      verify_email(wrong)
      expect(response.parsed_body["code"]).to eq("otp_locked")
      verify_email(code)
      expect(response.parsed_body["code"]).to eq("otp_locked")

      travel 16.minutes do
        request_email_code
        verify_email(last_email_code)
        expect(response).to have_http_status(:ok)
      end
    end

    it "compares codes in constant time" do
      active_email_member!
      request_email_code
      expect(ActiveSupport::SecurityUtils).to receive(:secure_compare).at_least(:once).and_call_original

      verify_email(last_email_code)
      expect(response).to have_http_status(:ok)
    end

    it "requires Turnstile when it is configured" do
      TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: false, code: "turnstile_verification_failed") }

      request_email_code
      expect(response.parsed_body["error"]).to eq("turnstile_failed")
      email_signup
      expect(response.parsed_body["error"]).to eq("turnstile_failed")
      expect(ConsumerAccount.count + ConsumerEmailGuard.count).to eq(0)
    end
  end

  describe "send limits" do
    it "allows 3 codes per address in 15 minutes" do
      3.times do
        request_email_code("other@example.test")
        expect(response).to have_http_status(:accepted)
      end
      request_email_code("Other@example.test ")
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["code"]).to eq("otp_rate_limited")

      # Another address isn't affected.
      request_email_code("other2@example.test")
      expect(response).to have_http_status(:accepted)
    end

    it "allows 10 codes per address in a day" do
      start = Time.current
      10.times do |i|
        travel_to(start + (i * 16).minutes) { request_email_code }
        expect(response).to have_http_status(:accepted)
      end
      travel_to(start + (10 * 16).minutes) { request_email_code }
      expect(response).to have_http_status(:too_many_requests)

      travel_to(start + 1.day + 1.minute) { request_email_code }
      expect(response).to have_http_status(:accepted)
    end

    it "caps codes asked for from one connection in a day" do
      throttle = Rack::Attack.throttles.fetch("rewards/code_sends/ip/day")
      expect(throttle.period).to eq(1.day)
      expect(Rack::Attack::REWARDS_CODE_SENDS_PER_IP_PER_DAY).to eq(30)
      expect(throttle.limit.call(nil)).to eq(30)

      request = lambda do |path, method = "POST"|
        env = Rack::MockRequest.env_for(path, method: method, "REMOTE_ADDR" => "203.0.113.9")
        throttle.block.call(Rack::Attack::Request.new(env))
      end
      expect(request.call("/api/v1/rewards/otp")).to eq("203.0.113.9")
      expect(request.call("/api/v1/rewards/signup.json")).to eq("203.0.113.9")
      expect(request.call("/api/v1/rewards/otp/verify")).to be_nil
      expect(request.call("/api/v1/rewards/otp", "GET")).to be_nil
    end
  end

  describe "the sandbox allowlist" do
    it "refuses an address outside MEMBER_EMAIL_SIGNIN_ALLOWLIST before writing anything" do
      request_email_code("stranger@example.test")

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("sandbox_email_not_allowed")
      expect(ConsumerEmailGuard.count).to eq(0)
      expect(email_outbox).to be_empty
    end

    it "fails closed when the allowlist is empty" do
      stub_env("MEMBER_EMAIL_SIGNIN_ALLOWLIST" => nil)

      email_signup
      expect(response.parsed_body["code"]).to eq("sandbox_email_not_allowed")
      expect(ConsumerAccount.count).to eq(0)
    end

    it "sends to any address once email is live in production" do
      stub_env("PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live", "MEMBER_EMAIL_SIGNIN_ALLOWLIST" => nil)
      TurnstileVerifier.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: true) }

      email_signup(email: "stranger@example.test")
      expect(response).to have_http_status(:accepted)
      expect(email_outbox.map { |mail| mail[:to] }).to eq([ [ "stranger@example.test" ] ])
    end

    it "checks the allowlist again at send time" do
      email_signup
      ConsumerOtpChallenge.sole.update_columns(consumed_at: nil)
      stub_env("MEMBER_EMAIL_SIGNIN_ALLOWLIST" => "someone-else@example.test")

      expect { ConsumerOtpDelivery.deliver_email(email: address, code: "123456", purpose: "sign_in") }
        .to raise_error(ConsumerOtpDelivery::DeliveryUnavailable)
    end
  end

  describe "delivery" do
    it "sends through Resend with the API key and never logs the address or the code" do
      ConsumerOtpDelivery.email_sender = nil
      stub_env("RESEND_API_KEY" => "re_spec_key")
      sent = []
      allow(ResendEmailClient).to receive(:post) do |envelope:, api_key:, **|
        sent << [ envelope, api_key ]
        ResendEmailClient::Response.new(delivered: true, status: "delivered", message_id: "m1", error_class: nil)
      end

      log = capture_rails_log { email_signup }

      expect(response).to have_http_status(:accepted)
      envelope, key = sent.sole
      expect(key).to eq("re_spec_key")
      expect(envelope).to include(from: "Current Guam <codes@example.test>", to: [ address ])
      code = envelope[:text][/\d{6}/]
      expect(log).not_to include(address, code)
      expect(ConsumerOtpChallenge.sole.delivery_failed_at).to be_nil
    end

    it "answers 503 and writes nothing when email can't be sent" do
      ConsumerOtpDelivery.email_sender = nil
      stub_env("RESEND_API_KEY" => nil)

      email_signup
      expect(response).to have_http_status(:service_unavailable)
      expect(response.parsed_body["code"]).to eq("otp_delivery_unavailable")
      expect(ConsumerAccount.count + ConsumerEmailGuard.count).to eq(0)
    end

    it "makes the code unusable when Resend refuses it" do
      ConsumerOtpDelivery.email_sender = ->(_) { { delivered: false, status: "rejected_http_422" } }

      email_signup
      expect(ConsumerOtpChallenge.sole.delivery_failed_at).to be_present
    end

    it "sends nothing when the address changed after the code was asked for" do
      ConsumerOtpDeliveryJob.queue_adapter = :test
      email_signup
      ConsumerAccount.sole.update!(email: "other@example.test")

      job = ConsumerOtpDeliveryJob.queue_adapter.enqueued_jobs.sole
      ConsumerOtpDeliveryJob.new.perform(*ActiveJob::Arguments.deserialize(job["arguments"]))
      expect(email_outbox).to be_empty
      expect(ConsumerOtpChallenge.sole.delivery_failed_at).to be_present
    end
  end

  describe "an email-only member's settings" do
    it "can't change or remove the sign-in address, or turn on texts" do
      account = active_email_member!
      token = ConsumerTokens.issue!(account).access_token

      patch "/api/v1/rewards/me", params: { email: "new@example.test" }.to_json, headers: json_headers(bearer(token))
      expect(response.parsed_body["code"]).to eq("email_is_sign_in")
      patch "/api/v1/rewards/me", params: { email: "" }.to_json, headers: json_headers(bearer(token))
      expect(response.parsed_body["code"]).to eq("email_is_sign_in")
      patch "/api/v1/rewards/me",
            params: { sms_marketing_opt_in: true, sms_consent_text_version: ConsentWording.version("sms_app") }.to_json,
            headers: json_headers(bearer(token))
      expect(response.parsed_body["code"]).to eq("phone_required")
      expect(account.reload).to have_attributes(email: address, sms_marketing_opt_in: false)
    end

    it "can turn marketing emails on and close the account, which frees the address" do
      account = active_email_member!
      token = ConsumerTokens.issue!(account).access_token

      patch "/api/v1/rewards/me",
            params: { email_marketing_opt_in: true, email_consent_text_version: ConsentWording.version("email") }.to_json,
            headers: json_headers(bearer(token))
      expect(response).to have_http_status(:ok)
      expect(MarketingEligibility.check(account.reload, "email").reason).to be_nil

      delete "/api/v1/rewards/me", headers: json_headers(bearer(token))
      expect(response).to have_http_status(:ok)
      expect(account.reload).to have_attributes(status: "closed", email: nil, email_digest: nil)

      email_signup
      expect(response).to have_http_status(:accepted)
      expect(ConsumerAccount.open_accounts.sole.id).not_to eq(account.id)
    end
  end

  describe "a phone number someone else started a Join with (Neon r3 B-1)" do
    let(:attacker) { "other@example.test" }

    def confirm_links_for(account)
      NotificationDelivery.where(alert_kind: "email_confirmation", subject_id: account.id)
    end

    # The attacker knows the victim's unjoined number, not their phone: a pending row with the
    # attacker's address on it.
    def squat_phone!
      post_json "/api/v1/rewards/signup",
                signup_payload(birth_date: adult_dob, phone: demo_phone(1), email: attacker, email_marketing_opt_in: true)
      expect(response).to have_http_status(:accepted)
      ConsumerAccount.find_by!(phone_e164: demo_phone(1))
    end

    it "sends the owner no sign-in code for it, and the same answer as an unknown number" do
      squat_phone!
      sandbox_outbox.clear

      post_json "/api/v1/rewards/otp", { phone: demo_phone(2) }
      unknown = [ response.status, response.parsed_body.except("sandbox_otp") ]
      post_json "/api/v1/rewards/otp", { phone: demo_phone(1) }
      expect([ response.status, response.parsed_body ]).to eq(unknown)
      expect(response.parsed_body).not_to have_key("sandbox_otp")
      expect(sandbox_outbox).to be_empty
      expect(ConsumerOtpChallenge.where(purpose: "sign_in")).to be_empty
    end

    it "never activates with the attacker's address, mails it no confirm link, and lets it never sign in" do
      squatted = squat_phone!

      # The owner signs in: nothing to enter. They Join instead, with their own details.
      post_json "/api/v1/rewards/otp", { phone: demo_phone(1) }
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: demo_phone(1))
      post_json "/api/v1/rewards/otp/verify", { phone: demo_phone(1), code: response.parsed_body["sandbox_otp"] }
      expect(response).to have_http_status(:ok)

      expect(squatted.reload).to have_attributes(status: "active", email: nil, email_marketing_opt_in: false)
      expect(confirm_links_for(squatted)).to be_empty

      request_email_code(attacker)
      verify_email(last_email_code.to_s.presence || "000000", attacker)
      expect(response.parsed_body["code"]).to eq("otp_invalid")
      expect(ConsumerSession.where(consumer_account_id: squatted.id).count).to eq(1)
    end

    it "refuses any code but the Join's own on a pending account (backstop)" do
      squatted = squat_phone!
      sign_in_code = ConsumerOtpIssuer.create_challenge!(account: squatted, contact: ConsumerOtpContact.new("phone", demo_phone(1)),
                                                         purpose: "sign_in", remote_ip: "203.0.113.5").code

      post_json "/api/v1/rewards/otp/verify", { phone: demo_phone(1), code: sign_in_code }
      expect(response.parsed_body["code"]).to eq("otp_invalid")
      expect(squatted.reload.status).to eq("pending_verification")
      expect(confirm_links_for(squatted)).to be_empty
    end

    it "still sends the confirm link when the person who Joined enters their own code" do
      post_json "/api/v1/rewards/signup", signup_payload(birth_date: adult_dob, phone: demo_phone(1), email: address)
      post_json "/api/v1/rewards/otp/verify", { phone: demo_phone(1), code: response.parsed_body["sandbox_otp"] }

      expect(response).to have_http_status(:ok)
      account = ConsumerAccount.find_by!(phone_e164: demo_phone(1))
      expect(account.email).to eq(address)
      expect(confirm_links_for(account).size).to eq(1)
    end
  end

  describe "an address several members share" do
    let(:notices) { email_outbox.select { |mail| mail[:subject] == "Signing in to Current Guam" } }

    # A phone member with `address` on file, verified (the confirm link) unless told not.
    def phone_member_with_address!(suffix, verified: true)
      account = create_active_member!(demo_phone(suffix))
      account.update!(email: address, email_verified_at: verified ? Time.current : nil)
      account
    end

    it "lets several phone members keep the same confirmed address (consent and unsubscribe are per address)" do
      first = phone_member_with_address!(1)
      second = create_active_member!(demo_phone(2))
      second.update!(email: address)
      token = EmailConfirmation.token_for(second, issued_at: Time.current)

      expect(EmailConfirmation.confirm!(token)).to eq(:confirmed)
      expect([ first, second ].map { |a| a.reload.email_verified_at }).to all(be_present)
    end

    it "signs in to neither when two phone members confirmed it: no code, the same answer, a notice to use the phone" do
      phone_member_with_address!(1)
      phone_member_with_address!(2)

      request_email_code("other@example.test")
      unknown = [ response.status, response.parsed_body ]
      request_email_code
      expect([ response.status, response.parsed_body ]).to eq(unknown)

      expect(ConsumerOtpChallenge.count).to eq(0)
      notice = notices.sole
      expect(notice[:to]).to eq([ address ])
      expect(notice[:text]).to include("on more than one Rewards account", "Sign in with your mobile number instead")
      expect(notice[:text]).to include("call Ambros HQ at +1 (671) 477-1826")
      expect(notice[:text]).not_to match(/\b\d{6}\b/)

      verify_email("123456")
      expect(response.parsed_body["code"]).to eq("otp_invalid")
      expect(ConsumerSession.count).to eq(0)
      expect(ConsumerEmailGuard.find_by!(email_digest: ConsumerEmail.digest(address)).failed_attempts).to eq(1)
    end

    it "names the member support email and phone in the notice" do
      SiteSetting.current.update!(current_support_email: "help@example.test", current_support_phone: "(671) 000-0100")
      phone_member_with_address!(1)
      phone_member_with_address!(2)

      request_email_code
      expect(notices.sole[:text]).to include("contact Current Guam at help@example.test or (671) 000-0100 to sort it out.")
    end

    it "creates nothing when someone joins with it, and sends the same notice" do
      phone_member_with_address!(1)
      phone_member_with_address!(2)

      email_signup
      expect(response).to have_http_status(:accepted)
      expect(ConsumerAccount.count).to eq(2)
      expect(notices.size).to eq(1)
    end

    it "signs in to the one phone member who confirmed it, never to one who only typed it" do
      verified = phone_member_with_address!(1)
      phone_member_with_address!(2, verified: false)

      request_email_code
      verify_email(last_email_code)
      expect(response.parsed_body.dig("consumer", "public_reference")).to eq(verified.public_reference)
    end

    it "always signs in to the email-only member who holds it, even if phone members confirmed it too" do
      email_only = active_email_member!
      phone_member_with_address!(1)
      phone_member_with_address!(2)
      email_outbox.clear

      request_email_code
      expect(notices).to be_empty
      verify_email(last_email_code)
      expect(response.parsed_body.dig("consumer", "public_reference")).to eq(email_only.public_reference)
    end

    context "when someone started a Join with the address and never entered the code (Neon r2 SF-1)" do
      # The squatter: a pending email-only row with the marketing box ticked by whoever typed it.
      def squat!
        email_signup(email_marketing_opt_in: true)
        expect(response).to have_http_status(:accepted)
        email_outbox.clear
        ConsumerAccount.find_by!(phone_e164: nil, status: "pending_verification")
      end

      it "signs the confirmed phone member in, never the pending squatter" do
        squatter = squat!
        victim = phone_member_with_address!(1)

        request_email_code
        verify_email(last_email_code)

        expect(response).to have_http_status(:ok)
        expect(response.parsed_body.dig("consumer", "public_reference")).to eq(victim.public_reference)
        expect(squatter.reload).to have_attributes(status: "pending_verification", email_verified_at: nil)
        expect(ConsentEvent.where(consumer_account_id: squatter.id)).to be_empty
      end

      it "with two confirmed phone members, answers generically and never picks the squatter" do
        squatter = squat!
        phone_member_with_address!(1)
        phone_member_with_address!(2)

        expect { request_email_code }.not_to change(ConsumerOtpChallenge, :count)
        expect(notices.size).to eq(1)
        verify_email("123456")
        expect(response.parsed_body["code"]).to eq("otp_invalid")
        expect(squatter.reload.status).to eq("pending_verification")
      end

      it "records no consent for the unverified row, and a sign-in request can't finish it" do
        squatter = squat!
        expect(ConsentEvent.where(consumer_account_id: squatter.id)).to be_empty

        request_email_code("other@example.test")
        unknown = [ response.status, response.parsed_body ]
        request_email_code
        expect([ response.status, response.parsed_body ]).to eq(unknown)
        expect(email_outbox).to be_empty
        expect(squatter.reload).to have_attributes(status: "pending_verification")
        expect(ConsentEvent.where(consumer_account_id: squatter.id)).to be_empty
      end

      it "lets the address's owner Join over it with their own choices" do
        squatter = squat!
        email_signup(email_marketing_opt_in: false)
        verify_email(last_email_code)

        expect(response).to have_http_status(:ok)
        expect(squatter.reload).to have_attributes(status: "active", email_marketing_opt_in: false)
        expect(ConsentEvent.where(consumer_account_id: squatter.id)).to be_empty
      end
    end

    it "sends no notice once the address moved off the account the notice was queued for" do
      ConsumerEmailNoticeJob.queue_adapter = :test
      first = phone_member_with_address!(1)
      phone_member_with_address!(2)
      request_email_code
      first.update!(email: "moved@example.test")

      job = ConsumerEmailNoticeJob.queue_adapter.enqueued_jobs.sole
      expect(job["arguments"].to_s).not_to include(address)
      ConsumerEmailNoticeJob.new.perform(*ActiveJob::Arguments.deserialize(job["arguments"]))
      expect(notices).to be_empty
    ensure
      ConsumerEmailNoticeJob.queue_adapter = ActiveJob::Base.queue_adapter
    end
  end
end
