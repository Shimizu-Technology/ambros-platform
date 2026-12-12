require "rails_helper"

RSpec.describe "Consumer PII encryption at rest and row invariants" do
  def create_account(phone:, email: "same@example.test", **attrs)
    now = Time.current
    ConsumerAccount.create!(
      phone_e164: phone, email: email,
      age_verified_at: now, exclusion_attested_at: now, residency_attested_at: now, **attrs
    )
  end

  def raw_row(table, id, *columns)
    ApplicationRecord.connection.select_one("SELECT #{columns.join(', ')} FROM #{table} WHERE id = #{Integer(id)}")
  end

  it "declares phone_e164 deterministic and email non-deterministic" do
    expect(ConsumerAccount.type_for_attribute(:phone_e164)).to be_deterministic
    expect(ConsumerAccount.type_for_attribute(:email)).not_to be_deterministic
    expect(ConsumerOtpChallenge.type_for_attribute(:phone_e164)).to be_deterministic
  end

  it "has no date-of-birth, birth-year or age column anywhere in the consumer tables" do
    %w[consumer_accounts consumer_otp_challenges consumer_phone_guards consumer_sessions consumer_refresh_tokens].each do |table|
      columns = ApplicationRecord.connection.columns(table).map(&:name)
      expect(columns.grep(/birth|dob|year|\Aage\z/)).to be_empty
    end
    expect(ConsumerAccount.new).not_to respond_to(:birth_date)
  end

  it "stores phone_e164 and email as ciphertext, never plaintext" do
    account = create_account(phone: demo_phone(1), email: "member@example.test")
    raw = raw_row(:consumer_accounts, account.id, :phone_e164, :email)

    expect(raw["phone_e164"]).not_to include(demo_phone(1).delete("+"))
    expect(raw["email"]).not_to include("member@example.test")
    raw.each_value { |ciphertext| expect(JSON.parse(ciphertext)).to include("p", "h") }

    expect(account.reload).to have_attributes(phone_e164: demo_phone(1), email: "member@example.test")
  end

  it "uses deterministic phone ciphertext (exact lookup, same value in accounts and challenges)" do
    account = create_account(phone: demo_phone(1))
    challenge = account.consumer_otp_challenges.create!(
      phone_e164: demo_phone(1), purpose: "signup", delivery_mode: "sandbox",
      code_hash: ConsumerOtpChallenge.digest_code("123456"), expires_at: 10.minutes.from_now
    )

    account_cipher = raw_row(:consumer_accounts, account.id, :phone_e164)["phone_e164"]
    challenge_cipher = raw_row(:consumer_otp_challenges, challenge.id, :phone_e164)["phone_e164"]
    expect(challenge_cipher).to eq(account_cipher)
    expect(challenge_cipher).not_to include(demo_phone(1).delete("+"))
    expect(ConsumerAccount.find_by(phone_e164: demo_phone(1))).to eq(account)
    expect(ConsumerOtpChallenge.for_phone(demo_phone(1)).sole).to eq(challenge)
  end

  it "uses non-deterministic email ciphertext (equal values encrypt differently)" do
    first = create_account(phone: demo_phone(1))
    second = create_account(phone: demo_phone(2))

    first_raw = raw_row(:consumer_accounts, first.id, :email)
    second_raw = raw_row(:consumer_accounts, second.id, :email)
    expect(first_raw["email"]).not_to eq(second_raw["email"])
  end

  it "keeps phone numbers unique and filters PII from inspect output" do
    account = create_account(phone: demo_phone(1))
    expect { create_account(phone: demo_phone(1)) }.to raise_error(ActiveRecord::RecordInvalid)
    expect(account.inspect).not_to include(demo_phone(1), "same@example.test")
  end

  it "refuses to activate an account without a recorded age verification (model backstop)" do
    account = create_account(phone: demo_phone(1))
    account.age_verified_at = nil
    account.status = "active"
    account.phone_verified_at = Time.current

    expect(account).not_to be_valid
    expect(account.errors[:age_verified_at]).to include("must be recorded before an account is active")
  end

  describe "database constraints" do
    let(:account) { create_account(phone: demo_phone(1)) }

    it "refuses an active account without a verified phone or email" do
      expect { account.update_columns(status: "active") }.to raise_error(ActiveRecord::StatementInvalid, /active_requires_verified_contact/)
    end

    it "allows an active email-only account once its email is verified" do
      account.update!(email: "member@example.test")
      expect { account.update_columns(phone_e164: nil, status: "active", email_verified_at: Time.current) }.not_to raise_error
    end

    it "keeps email_digest in step with the email" do
      account.update!(email: "member@example.test")
      expect(account.email_digest).to eq(ConsumerEmail.digest("member@example.test"))
      account.update!(email: nil)
      expect(account.email_digest).to be_nil
      expect { account.update_columns(email_digest: "0" * 64) }.to raise_error(ActiveRecord::StatementInvalid, /email_digest_matches_email/)
    end

    it "lets phone accounts share a verified email, but not two open email-only accounts" do
      account.update!(email: "member@example.test", email_verified_at: Time.current)
      other = create_account(phone: demo_phone(2))
      expect { other.update!(email: "member@example.test", email_verified_at: Time.current) }.not_to raise_error

      first_only = create_account(phone: demo_phone(3), email: "only@example.test")
      first_only.update_columns(phone_e164: nil)
      second_only = create_account(phone: demo_phone(4), email: "only@example.test")
      expect { second_only.update_columns(phone_e164: nil) }.to raise_error(ActiveRecord::RecordNotUnique)
    end

    it "refuses a closed account that still holds PII" do
      expect { account.update_columns(status: "closed", closed_at: Time.current, anonymized_at: Time.current) }
        .to raise_error(ActiveRecord::StatementInvalid, /closed_is_anonymized/)
    end

    it "refuses an open account with neither a phone nor an email" do
      expect { account.update_columns(phone_e164: nil, email: nil, email_digest: nil) }
        .to raise_error(ActiveRecord::StatementInvalid, /open_requires_contact/)
    end

    it "refuses any account without age_verified_at" do
      expect { account.update_columns(age_verified_at: nil) }.to raise_error(ActiveRecord::NotNullViolation)
    end

    it "refuses SMS opt-in without a consent timestamp" do
      expect { account.update_columns(sms_marketing_opt_in: true) }.to raise_error(ActiveRecord::StatementInvalid, /sms_opt_in_requires_consent_at/)
    end
  end
end
