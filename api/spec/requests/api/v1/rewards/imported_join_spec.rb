require "rails_helper"
require "csv"
require "tempfile"

RSpec.describe "Joining with imported Rewards", type: :request do
  let(:phone) { demo_phone(1) }
  let(:email) { "member@example.test" }
  let(:account) { ConsumerAccount.sole }

  before do
    stub_env("OTP_DELIVERY_MODE" => "sandbox", "SANDBOX_OTP_ALLOWLIST" => phone,
             "MEMBER_EMAIL_SIGNIN_ALLOWLIST" => email, "MEMBER_EMAIL_FROM" => "Current Guam <codes@example.test>",
             "PLATFORM_MODE" => nil, "EMAIL_DELIVERY_MODE" => nil)
    capture_sandbox_otps!
    capture_email_codes!
    configure_test_clerk_jwks!
    owner = staff_with_roles!("owner")
    token = build_staff_jwt(sub: owner.clerk_user_id, mfa: true)
    Tempfile.create("join") do |file|
      columns = YAML.safe_load_file(RewardImport::Export::MAPPING).fetch("columns")
      at = "2024-01-01T12:00:00+10:00"
      values = { member_id: "demo", phone: phone, email: email, balance: 55, lifetime: 55, joined: "2024-01-01",
                 status: "active", attested_at: at, sms_consent: "yes", sms_at: at, sms_text: "Demo texts",
                 email_consent: "yes", email_at: at, email_text: "Demo emails" }
      file.write(CSV.generate_line(columns.values))
      file.write(CSV.generate_line(values.values_at(*columns.keys.map(&:to_sym))))
      file.flush
      RewardImport.new(token: token, output: StringIO.new, dry_run: false).import(path: file.path)
    end
    expect(RewardLedgerEntry.balance_for(account.id)).to eq(55)
  end

  def join(**params)
    payload = signup_payload(birth_date: "1990-06-15", **params)
    post "/api/v1/rewards/signup", params: payload.to_json, headers: json_headers
    expect(response).to have_http_status(:accepted)
    params[:phone] ? response.parsed_body.fetch("sandbox_otp") : last_email_code
  end

  def verify(**params)
    post "/api/v1/rewards/otp/verify", params: params.to_json, headers: json_headers
  end

  %i[phone email].each do |channel|
    [ true, false ].each do |opt_in|
      it "keeps the import until #{channel} verification and records the new choice (opt-in #{opt_in})" do
        before_join = account.attributes
        sms = channel == :phone && opt_in
        code = join(phone: channel == :phone ? phone : nil, email: email,
                    sms_marketing_opt_in: sms, email_marketing_opt_in: opt_in)
        expect(account.reload.attributes).to eq(before_join)
        expect(ConsumerAccount.count).to eq(1)
        expect(ConsentEvent.pluck(:source)).to eq(%w[legacy_import legacy_import])
        expect(ConsumerOtpChallenge.sole.import_signup_before_type_cast).not_to include(email)
        verify(channel => public_send(channel), code: code)
        expect(response).to have_http_status(:ok)
        expect(ConsumerAccount.sole).to eq(account)
        expect(RewardLedgerEntry.balance_for(account.id)).to eq(55)
        expect(account.reload).to have_attributes(status: "active", email: email, phone_e164: phone,
                                                  sms_marketing_opt_in: sms, email_marketing_opt_in: opt_in)
        verified_at = account.public_send("#{channel}_verified_at")
        expect(verified_at).to be_present
        expect(ConsumerOtpChallenge.sole.import_signup).to be_nil
        { "sms" => sms, "email" => opt_in }.each do |name, on|
          event = ConsentEvent.where(channel: name, source: "signup").sole
          expect(event).to have_attributes(action: on ? "opt_in" : "opt_out", occurred_at: verified_at)
          expect(account.public_send("#{name}_consent_at")).to eq(on ? verified_at : nil)
          expect(account.public_send("#{name}_consent_version")).to eq(event.consent_text_version)
        end
      end
    end
  end

  it "ignores a failed replacement and keeps the address when omitted on the successful phone Join" do
    before_join = account.attributes
    join(phone: phone, email: "replacement@example.test")
    verify(phone: phone, code: "invalid")
    expect(response).not_to have_http_status(:ok)
    expect(account.reload.attributes).to eq(before_join)
    code = join(phone: phone)
    verify(phone: phone, code: code)
    expect(response).to have_http_status(:ok)
    expect(account.reload.email).to eq(email)
    expect(ConsentEvent.where(source: "signup").pluck(:action)).to eq(%w[opt_out opt_out])
  end

  it "applies a replacement only after verifying its own phone Join code" do
    code = join(phone: phone, email: "replacement@example.test", email_marketing_opt_in: true)
    expect(account.reload.email).to eq(email)
    verify(phone: phone, code: code)
    expect(response).to have_http_status(:ok)
    expect(account.reload).to have_attributes(email: "replacement@example.test", email_verified_at: nil)
    expect(ConsentEvent.where(channel: "email", source: "signup").order(:id).pluck(:action)).to eq(%w[opt_out opt_in])
  end
end
