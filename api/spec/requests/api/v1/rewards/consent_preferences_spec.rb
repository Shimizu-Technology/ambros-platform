require "rails_helper"

# Slice N2: marketing consent at signup and on the Preferences screen (PATCH /rewards/me), the
# consent_events record, closure and MarketingEligibility (legal-compliance LC-10, LC-11, LC-22).
RSpec.describe "Rewards contact preferences and consent", type: :request do
  let(:phone) { demo_phone(31) }
  let(:sms_version) { ConsentWording.version("sms_signup") }
  let(:sms_app_version) { ConsentWording.version("sms_app") }
  let(:email_version) { ConsentWording.version("email") }

  before do
    stub_env("OTP_DELIVERY_MODE" => "sandbox", "SANDBOX_OTP_ALLOWLIST" => phone, "PLATFORM_MODE" => nil)
    capture_sandbox_otps!
  end

  def post_json(path, payload, headers = {})
    post path, params: payload.to_json, headers: json_headers(headers)
  end

  def patch_me(token, payload)
    patch "/api/v1/rewards/me", params: payload.to_json, headers: json_headers(bearer(token))
  end

  def events(channel = nil)
    scope = ConsentEvent.order(:id)
    channel ? scope.where(channel: channel) : scope
  end

  def sign_up!(**overrides)
    sign_up_and_verify!(phone: phone, **overrides).dig("session", "access_token")
  end

  describe "signup" do
    it "records each ticked box with its exact words once the number is verified" do
      post_json "/api/v1/rewards/signup",
                signup_payload(birth_date: "1990-06-15", phone: phone, email: "Member@Example.test",
                               sms_marketing_opt_in: true, email_marketing_opt_in: true)
      expect(response).to have_http_status(:accepted)
      # Nothing is proof until the number is the member's.
      expect(ConsentEvent.count).to eq(0)

      verified_at = 2.minutes.from_now.change(usec: 0)
      travel_to(verified_at) do
        post_json "/api/v1/rewards/otp/verify", { phone: phone, code: response.parsed_body["sandbox_otp"] }
      end
      expect(response).to have_http_status(:ok)
      account = ConsumerAccount.sole
      # The time on record is the verification, not the earlier form submit.
      expect(ConsentEvent.pluck(:occurred_at)).to all(eq(verified_at))
      expect(account).to have_attributes(sms_consent_at: verified_at, email_consent_at: verified_at)

      sms = events("sms").sole
      expect(sms).to have_attributes(action: "opt_in", source: "signup", consent_text_version: sms_version,
                                     consumer_account_id: account.id, contact_hmac: ConsentEvent.contact_hmac("sms", phone))
      expect(sms.consent_text).to include("recurring automated marketing text messages from Current Guam (Ambros Inc.)",
                                          "Consent isn’t required", "Msg & data rates may apply",
                                          "Reply STOP to cancel, HELP for help")
      expect(sms.consent_text_sha256).to eq(Digest::SHA256.hexdigest(sms.consent_text))

      email = events("email").sole
      expect(email).to have_attributes(action: "opt_in", source: "signup", consent_text_version: email_version,
                                       contact_hmac: ConsentEvent.contact_hmac("email", "member@example.test"))
      expect(account).to have_attributes(email: "member@example.test", email_verified_at: nil,
                                         email_marketing_opt_in: true, sms_marketing_opt_in: true,
                                         sms_consent_version: sms_version, email_consent_version: email_version)
      expect(MarketingEligibility.allowed?(account, "sms")).to be(true)
      # Emails wait for the address to be confirmed (verification ships with N3).
      expect(MarketingEligibility.check(account, "email").reason).to eq(:email_unverified)
      account.update!(email_verified_at: Time.current)
      expect(MarketingEligibility.allowed?(account, "email")).to be(true)
      expect(response.parsed_body["consumer"]).to include("email_marketing_opt_in" => true, "email_verified" => false)
    end

    it "records nothing when the boxes are left unticked" do
      sign_up!
      expect(ConsentEvent.count).to eq(0)
      expect(MarketingEligibility.check(ConsumerAccount.sole, "sms").reason).to eq(:not_opted_in)
    end

    it "refuses a ticked box without the current wording version, creating nothing" do
      [ nil, "sms-signup-2020-01-01" ].each do |version|
        post_json "/api/v1/rewards/signup",
                  signup_payload(birth_date: "1990-06-15", phone: phone, sms_marketing_opt_in: true)
                    .merge(sms_consent_text_version: version)
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["code"]).to eq("consent_text_outdated")
      end
      expect(ConsumerAccount.count).to eq(0)
    end

    it "refuses the email box without an email address" do
      post_json "/api/v1/rewards/signup",
                signup_payload(birth_date: "1990-06-15", phone: phone, email_marketing_opt_in: true)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("email_required")
      expect(ConsumerAccount.count).to eq(0)
    end
  end

  describe "PATCH /api/v1/rewards/me" do
    it "round-trips marketing texts: off at once, back on only with the in-app words and the masked number" do
      token = sign_up!(sms_marketing_opt_in: true)
      account = ConsumerAccount.sole

      patch_me(token, sms_marketing_opt_in: false)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("consumer", "sms_marketing_opt_in")).to be(false)
      expect(events("sms").last).to have_attributes(action: "opt_out", source: "preferences", consent_text: nil)
      expect(account.reload).to have_attributes(sms_marketing_opt_in: false, sms_consent_at: nil, sms_consent_version: nil)
      expect(MarketingEligibility.check(account, "sms").reason).to eq(:not_opted_in)

      # A toggle alone isn't consent: the request must name the words the app showed.
      patch_me(token, sms_marketing_opt_in: true)
      expect(response.parsed_body["code"]).to eq("consent_text_outdated")
      patch_me(token, sms_marketing_opt_in: true, sms_consent_text_version: sms_version)
      expect(response.parsed_body["code"]).to eq("consent_text_outdated")

      patch_me(token, sms_marketing_opt_in: true, sms_consent_text_version: sms_app_version)
      expect(response).to have_http_status(:ok)
      opt_in = events("sms").last
      expect(opt_in).to have_attributes(action: "opt_in", source: "preferences", consent_text_version: sms_app_version)
      expect(opt_in.consent_text).to include("at •••-•••-#{phone[-4..]}.", "Yes, text me")
      expect(opt_in.consent_text).not_to include(phone)
      expect(events("sms").pluck(:action)).to eq(%w[opt_in opt_out opt_in])
      expect(MarketingEligibility.allowed?(account.reload, "sms")).to be(true)
    end

    it "saves an email unverified and round-trips marketing emails" do
      token = sign_up!

      patch_me(token, email_marketing_opt_in: true, email_consent_text_version: email_version)
      expect(response.parsed_body["code"]).to eq("email_required")

      patch_me(token, email: " New@Example.test ")
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["consumer"]).to include("email" => "new@example.test", "email_verified" => false,
                                                          "email_marketing_opt_in" => false)
      expect(ConsentEvent.count).to eq(0)

      patch_me(token, email_marketing_opt_in: true, email_consent_text_version: email_version)
      expect(response).to have_http_status(:ok)
      expect(events("email").sole).to have_attributes(action: "opt_in", source: "preferences",
                                                      contact_hmac: ConsentEvent.contact_hmac("email", "new@example.test"))

      patch_me(token, email_marketing_opt_in: false)
      expect(events("email").pluck(:action)).to eq(%w[opt_in opt_out])
      expect(MarketingEligibility.check(ConsumerAccount.sole, "email").reason).to eq(:not_opted_in)
    end

    it "moves email consent to a new address and drops it with the address" do
      token = sign_up!(email: "old@example.test", email_marketing_opt_in: true)
      old_hmac = ConsentEvent.contact_hmac("email", "old@example.test")
      new_hmac = ConsentEvent.contact_hmac("email", "new@example.test")

      # Emails are on, so the new address needs the words too.
      patch_me(token, email: "new@example.test")
      expect(response.parsed_body["code"]).to eq("consent_text_outdated")
      expect(ConsumerAccount.sole.email).to eq("old@example.test")

      patch_me(token, email: "new@example.test", email_consent_text_version: email_version)
      expect(response).to have_http_status(:ok)
      expect(events("email").pluck(:action, :contact_hmac)).to eq([ [ "opt_in", old_hmac ], [ "opt_out", old_hmac ],
                                                                   [ "opt_in", new_hmac ] ])
      expect(MarketingEligibility.check(ConsumerAccount.sole, "email").reason).to eq(:email_unverified)

      patch_me(token, email: "")
      expect(response.parsed_body["consumer"]).to include("email" => nil, "email_marketing_opt_in" => false)
      expect(events("email").last).to have_attributes(action: "opt_out", contact_hmac: new_hmac)
    end

    it "never opts a new address in when the same request turns emails off" do
      token = sign_up!(email: "old@example.test", email_marketing_opt_in: true)
      old_hmac = ConsentEvent.contact_hmac("email", "old@example.test")
      new_hmac = ConsentEvent.contact_hmac("email", "new@example.test")

      patch_me(token, email: "new@example.test", email_marketing_opt_in: false)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["consumer"]).to include("email" => "new@example.test", "email_marketing_opt_in" => false)
      expect(events("email").pluck(:action, :contact_hmac)).to eq([ [ "opt_in", old_hmac ], [ "opt_out", old_hmac ] ])
      expect(ConsentEvent.where(contact_hmac: new_hmac)).to be_empty
    end

    it "writes one event for a double submit" do
      token = sign_up!
      2.times { patch_me(token, sms_marketing_opt_in: true, sms_consent_text_version: sms_app_version) }
      2.times { patch_me(token, sms_marketing_opt_in: false) }
      expect(response).to have_http_status(:ok)
      expect(events("sms").pluck(:action)).to eq(%w[opt_in opt_out])
    end

    it "refuses a bad email and needs a session" do
      token = sign_up!
      patch_me(token, email: "nope")
      expect(response.parsed_body["code"]).to eq("invalid_email")

      patch "/api/v1/rewards/me", params: { sms_marketing_opt_in: false }.to_json, headers: json_headers
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "closure" do
    it "keeps the phone and email suppressed after the account forgets them" do
      token = sign_up!(email: "member@example.test", sms_marketing_opt_in: true, email_marketing_opt_in: true)
      account = ConsumerAccount.sole
      phone_hmac = ConsentEvent.contact_hmac("sms", phone)
      email_hmac = ConsentEvent.contact_hmac("email", "member@example.test")

      delete "/api/v1/rewards/me", headers: bearer(token)
      expect(response).to have_http_status(:ok)

      expect(account.reload).to have_attributes(status: "closed", phone_e164: nil, email: nil,
                                                email_marketing_opt_in: false, sms_marketing_opt_in: false)
      expect(events.last(2).map { |e| [ e.channel, e.action, e.source ] })
        .to contain_exactly(%w[sms opt_out preferences], %w[email opt_out preferences])
      expect(ConsentEvent.suppressed_hmacs("sms")).to include(phone_hmac)
      expect(ConsentEvent.suppressed_hmacs("email")).to include(email_hmac)
      expect(MarketingEligibility.check(account, "sms").reason).to eq(:not_active)

      # The same number joins again without ticking the box: still suppressed, nothing sent.
      sign_up_and_verify!(phone: phone)
      rejoined = ConsumerAccount.find_by!(phone_e164: phone)
      expect(ConsentEvent.suppressed?("sms", phone_hmac)).to be(true)
      expect(MarketingEligibility.allowed?(rejoined, "sms")).to be(false)
    end

    it "records staff closures as staff" do
      account = create_active_member!(phone)
      ActiveRecord::Base.transaction do
        ConsentRecorder.opt_in!(account: account, channel: "sms", source: "signup", version: sms_version,
                                text: "words", at: Time.current)
      end
      staff = staff_with_roles!("owner")
      ConsumerAccountClosure.call(account: account, staff_user: staff)
      expect(events("sms").last).to have_attributes(action: "opt_out", source: "staff", consumer_account_id: account.id)
    end
  end

  describe MarketingEligibility do
    def opted_in_member(suffix)
      account = create_active_member!(demo_phone(suffix))
      ActiveRecord::Base.transaction do
        ConsentRecorder.opt_in!(account: account, channel: "sms", source: "signup", version: sms_version,
                                text: "words", at: Time.current)
      end
      account
    end

    it "allows an active, 21+, opted-in member whose number isn't suppressed" do
      expect(described_class.check(opted_in_member(40), "sms")).to have_attributes(allowed: true, reason: nil)
    end

    it "excludes paused, pending and closed accounts" do
      paused = opted_in_member(41)
      paused.update!(status: "suspended", suspended_at: Time.current, suspended_reason: "spec")
      expect(described_class.check(paused, "sms").reason).to eq(:not_active)

      pending = opted_in_member(42)
      pending.update_columns(status: "pending_verification")
      expect(described_class.check(pending, "sms").reason).to eq(:not_active)

      closed = opted_in_member(43)
      ConsumerAccountClosure.call(account: closed, staff_user: staff_with_roles!("owner"))
      expect(described_class.check(closed.reload, "sms").reason).to eq(:not_active)
      expect(described_class.check(nil, "sms").reason).to eq(:not_active)
    end

    it "excludes a member whose flag is on but whose record says otherwise" do
      unopted = create_active_member!(demo_phone(44))
      unopted.update!(sms_marketing_opt_in: true, sms_consent_at: Time.current)
      expect(described_class.check(unopted, "sms").reason).to eq(:not_opted_in)
    end

    it "excludes a number whose newest event, on any account, is an opt-out" do
      member = opted_in_member(45)
      ConsentEvent.create!(channel: "sms", action: "opt_out", source: "keyword", inbound_keyword: "STOP",
                           contact_hmac: ConsentEvent.contact_hmac("sms", member.phone_e164), occurred_at: 1.minute.from_now)
      expect(described_class.check(member, "sms").reason).to eq(:suppressed)
    end

    it "excludes a member with no email on file" do
      expect(described_class.check(opted_in_member(46), "email").reason).to eq(:no_contact)
    end
  end
end
