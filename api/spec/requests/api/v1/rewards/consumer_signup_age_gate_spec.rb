require "rails_helper"

# p2.04 safety invariant: under-21 signup creates nothing and sends nothing.
RSpec.describe "Rewards signup 21+ check (Pacific/Guam)", type: :request do
  let(:guam) { Time.find_zone!("Pacific/Guam") }
  let(:allowlisted_phone) { demo_phone(1) }
  let(:turnstile_calls) { [] }

  before do
    stub_env(
      "OTP_DELIVERY_MODE" => "sandbox",
      "SANDBOX_OTP_ALLOWLIST" => [ demo_phone(1), demo_phone(2), demo_phone(3) ].join(","),
      "PLATFORM_MODE" => nil
    )
    capture_sandbox_otps!
    calls = turnstile_calls
    TurnstileVerifier.custom_verifier = lambda do |token:, remote_ip:|
      calls << token
      TurnstileVerifier::Result.new(success: true, code: "verified")
    end
  end

  def post_signup(payload)
    post "/api/v1/rewards/signup", params: payload.to_json, headers: json_headers
  end

  def expect_nothing_created_or_sent
    expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
    expect(sandbox_outbox).to be_empty
    expect(turnstile_calls).to be_empty
  end

  describe "boundary matrix" do
    # Guam calendar date 2026-12-10.
    before { travel_to guam.local(2026, 12, 10, 9, 0) }

    it "passes on the exact 21st birthday (today - 21y)" do
      post_signup(signup_payload(birth_date: "2005-12-10"))

      expect(response).to have_http_status(:accepted)
      expect(ConsumerAccount.count).to eq(1)
      expect(ConsumerOtpChallenge.count).to eq(1)
      expect(sandbox_outbox.size).to eq(1)
    end

    it "refuses one day short of 21 (today - 21y + 1d) with 422, zero rows and zero OTPs" do
      post_signup(signup_payload(birth_date: "2005-12-11"))

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("error" => "age_requirement_not_met", "code" => "under_21")
      expect(response.body).not_to include("2005-12-11")
      expect_nothing_created_or_sent
    end

    it "refuses a minor years under 21" do
      post_signup(signup_payload(birth_date: "2010-01-01"))

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("under_21")
      expect_nothing_created_or_sent
    end
  end

  describe "Feb 29 birthdays turn 21 on Mar 1 in non-leap years" do
    # Born 2004-02-29; the 21st birthday year 2025 has no Feb 29.
    it "refuses on Feb 28 of the 21st year" do
      travel_to guam.local(2025, 2, 28, 23, 59)
      post_signup(signup_payload(birth_date: "2004-02-29"))

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("under_21")
      expect_nothing_created_or_sent
    end

    it "passes on Mar 1 of the 21st year" do
      travel_to guam.local(2025, 3, 1, 0, 1)
      post_signup(signup_payload(birth_date: "2004-02-29"))

      expect(response).to have_http_status(:accepted)
      expect(ConsumerAccount.count).to eq(1)
    end
  end

  describe "the date is the Guam calendar date, not UTC" do
    it "passes when Guam has reached the birthday while UTC is still the day before" do
      travel_to Time.utc(2026, 12, 9, 15, 0) # 2026-12-10 01:00 in Guam
      post_signup(signup_payload(birth_date: "2005-12-10"))

      expect(response).to have_http_status(:accepted)
    end

    it "refuses when Guam is still the day before the birthday" do
      travel_to Time.utc(2026, 12, 9, 13, 0) # 2026-12-09 23:00 in Guam
      post_signup(signup_payload(birth_date: "2005-12-10"))

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("under_21")
      expect_nothing_created_or_sent
    end
  end

  describe "invalid dates are a validation error (not a lockout) and still create nothing" do
    before { travel_to guam.local(2026, 12, 10, 9, 0) }

    {
      "Feb 30" => "1995-02-30",
      "Feb 29 in a non-leap year" => "1995-02-29",
      "month 13" => "1995-13-01",
      "2-digit year" => "95-02-14",
      "US slash format" => "02/14/1995",
      "future date" => "2027-01-01",
      "before 1900" => "1899-12-31",
      "free text" => "fourteenth of feb",
      "blank" => ""
    }.each do |label, value|
      it "refuses #{label} with 422 validation_failed" do
        post_signup(signup_payload(birth_date: value))

        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body).to include("error" => "validation_failed", "code" => "invalid_birth_date")
        expect_nothing_created_or_sent
      end
    end

    it "refuses a missing birth_date and a non-string birth_date" do
      post_signup(signup_payload(birth_date: nil).except(:birth_date))
      expect(response.parsed_body["code"]).to eq("invalid_birth_date")

      post_signup(signup_payload(birth_date: { year: 1990, month: 1, day: 1 }))
      expect(response.parsed_body["code"]).to eq("invalid_birth_date")

      post_signup(signup_payload(birth_date: 19_900_101))
      expect(response.parsed_body["code"]).to eq("invalid_birth_date")
      expect_nothing_created_or_sent
    end
  end

  describe "the 21+ check runs before every other step" do
    before { travel_to guam.local(2026, 12, 10, 9, 0) }

    it "answers under_21 before the sandbox allowlist, attestation or phone checks" do
      post_signup(birth_date: "2010-06-01", phone: demo_phone(50), exclusion_attested: false)

      expect(response.parsed_body["code"]).to eq("under_21")
      expect_nothing_created_or_sent
    end

    it "never touches an existing member's account or sends them a code" do
      sign_up_and_verify!(phone: allowlisted_phone, birth_date: "1990-06-15", email: "member@example.test")
      account = ConsumerAccount.last
      before_counts = consumer_row_counts
      sandbox_outbox.clear
      turnstile_calls.clear

      post_signup(signup_payload(birth_date: "2010-06-01", phone: allowlisted_phone, email: "other@example.test"))

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("under_21")
      expect(consumer_row_counts).to eq(before_counts)
      expect(sandbox_outbox).to be_empty
      expect(account.reload.email).to eq("member@example.test")
    end

    it "never queries a consumer table on the under-21 path" do
      consumer_queries = capture_queries(matching: /consumer_/i) do
        post_signup(signup_payload(birth_date: "2006-01-01"))
      end

      expect(response.parsed_body["code"]).to eq("under_21")
      expect(consumer_queries).to be_empty
    end
  end

  # p2.08 (Join age check 4): the date of birth is checked and dropped. A member who passes, signs
  # in and opts in leaves the date in no row of any table, in any spelling.
  describe "no birth date in the database" do
    before { travel_to guam.local(2026, 12, 10, 9, 0) }

    it "stores the date of birth nowhere after a passing signup and sign-in" do
      log = capture_rails_log do
        sign_up_and_verify!(phone: allowlisted_phone, birth_date: "1987-04-23", email: "dob-scan@example.test",
                            sms_marketing_opt_in: true)
      end
      expect(ConsumerAccount.count).to eq(1)
      expect(ConsentEvent.count).to eq(1)

      connection = ActiveRecord::Base.connection
      tables_containing = lambda do |text|
        connection.tables.select do |table|
          connection.select_value(
            "SELECT count(*) FROM #{connection.quote_table_name(table)} AS t WHERE t::text LIKE #{connection.quote("%#{text}%")}"
          ).to_i.positive?
        end
      end
      # The scan does see plain values: today's date is in the new rows' timestamps.
      expect(tables_containing.call("2026-12-1")).to include("consumer_accounts", "consent_events")
      spellings = [ "1987-04-23", "04/23/1987", "4/23/1987", "19870423", "23/04/1987" ]
      expect(spellings.flat_map { |spelling| tables_containing.call(spelling).map { |table| "#{table} (#{spelling})" } }).to be_empty
      spellings.each { |spelling| expect(log).not_to include(spelling) }

      # The raw scan can't read Active Record-encrypted columns (they hold ciphertext), so every
      # encrypted attribute of every row is also read back decrypted. The member's own email proves
      # the decryption ran; neither the date in any spelling nor its year may appear.
      Rails.application.eager_load!
      encrypted_models = ApplicationRecord.descendants.select { |model| model.encrypted_attributes.present? && model.table_exists? }
      decrypted = encrypted_models.flat_map do |model|
        model.find_each.flat_map do |row|
          model.encrypted_attributes.map { |attribute| [ "#{model.name}##{attribute}", row.public_send(attribute).to_s ] }
        end
      end
      expect(decrypted).to include([ "ConsumerAccount#email", "dob-scan@example.test" ])
      leaks = decrypted.select { |_where, value| (spellings + [ "1987" ]).any? { |spelling| value.include?(spelling) } }
      expect(leaks).to be_empty
    end

    it "has no column anywhere that could hold a date of birth, birth year or age" do
      columns = ActiveRecord::Base.connection.select_rows(<<~SQL).map { |table, column| "#{table}.#{column}" }
        SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'
      SQL
      # age_verified_at and age_verification_method (when and how, never the age) stay allowed.
      dob_like = /birth|(\A|_)dob(_|\z)|bday|(\A|_)age(_years|_in_years)?\z|years_old/i
      expect(columns.size).to be > 100
      expect(columns.grep(dob_like)).to be_empty
      expect("consumer_accounts.date_of_birth birth_year dob_month bday age age_years".split).to all(match(dob_like))
      expect(%w[age_verified_at age_verification_method age_gate_copy_version message usage_scope]).to all(satisfy { |c| !c.match?(dob_like) })
    end
  end

  describe "no birth date or phone in logs" do
    before { travel_to guam.local(2026, 12, 10, 9, 0) }

    it "keeps the under-21 date of birth and phone out of the Rails log" do
      log = capture_rails_log do
        post_signup(signup_payload(birth_date: "2008-03-14", phone: demo_phone(2), email: "minor@example.test"))
      end

      expect(response.parsed_body["code"]).to eq("under_21")
      expect(log).to include("[FILTERED]")
      expect(log).not_to include("2008-03-14")
      expect(log).not_to include(demo_phone(2))
      expect(log).not_to include(demo_phone(2).delete("+"))
      expect(log).not_to include("minor@example.test")
    end

    it "keeps split month/day/year DOB fields and OTP codes out of the log" do
      log = capture_rails_log do
        post "/api/v1/rewards/signup",
             params: { dob_month: "03", dob_day: "14", dob_year: "2008", birth_month: "03", year: "2008",
                       code: "123456" }.to_json,
             headers: json_headers
      end

      expect(log).to include("[FILTERED]")
      expect(log).not_to include('"2008"')
      expect(log).not_to include('"14"')
      expect(log).not_to include('"123456"')
    end

    it "filters every DOB, phone, email and code key through filter_parameters (the source any error reporter uses)" do
      filter = ActiveSupport::ParameterFilter.new(Rails.application.config.filter_parameters)
      filtered = filter.filter(
        "birth_date" => "2008-03-14", "dob" => "2008-03-14", "month" => "03", "day" => "14", "year" => "2008",
        "dob_year" => "2008", "birth_year" => "2008", "bday" => "2008-03-14", "phone" => demo_phone(1), "phone_e164" => demo_phone(1),
        "email" => "a@example.test", "code" => "123456", "otp_code" => "123456",
        "refresh_token" => "cgr_x", "access_token" => "x"
      )

      expect(filtered.values.uniq).to eq([ "[FILTERED]" ])
    end
  end
end
