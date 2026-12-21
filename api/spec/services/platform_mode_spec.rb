require "open3"
require "rake"
require "rails_helper"

RSpec.describe PlatformMode do
  describe ".verify!" do
    let(:valid_encryption_env) do
      {
        "ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY" => "spec-primary-key-32-chars-minimum",
        "ACTIVE_RECORD_ENCRYPTION_DETERMINISTIC_KEY" => "spec-deterministic-key-32-chars!!",
        "ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT" => "spec-derivation-salt-32-chars-ok!",
        "REWARD_QR_HMAC_KEY" => "spec-reward-qr-hmac-key-32-chars-minimum",
        "MARKETING_CONSENT_KEY" => "spec-marketing-consent-key-32-chars-min"
      }
    end

    let(:valid_preview_env) do
      valid_encryption_env.merge(
        "PLATFORM_MODE" => "preview",
        "OTP_DELIVERY_MODE" => "sandbox",
        "EMAIL_DELIVERY_MODE" => "sandbox",
        "EMAIL_SANDBOX_TO" => "admin@shimizu-technology.com"
      )
    end

    let(:valid_production_env) do
      valid_encryption_env.merge(
        "PLATFORM_MODE" => "production",
        "OTP_DELIVERY_MODE" => "sms",
        "EMAIL_DELIVERY_MODE" => "live"
      )
    end

    context "when Active Record Encryption keys are missing" do
      it "raises ConfigurationError if any required encryption key is blank" do
        PlatformMode::REQUIRED_ENCRYPTION_KEYS.each do |key|
          expect {
            described_class.verify!(env: valid_preview_env.merge(key => ""), db_environment: "preview")
          }.to raise_error(PlatformMode::ConfigurationError, /#{key}/)
        end
      end
    end

    context "when the Rewards QR HMAC key is missing or weak" do
      it "refuses weak previous keys during rotation" do
        expect {
          described_class.verify!(env: valid_preview_env.merge("REWARD_QR_HMAC_PREVIOUS_KEY" => "short"), db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /REWARD_QR_HMAC_PREVIOUS_KEY/)
      end

      it "refuses a blank, short, or development-fallback REWARD_QR_HMAC_KEY in preview and production" do
        [ "", "   ", "too-short-key", RewardQrToken::DEV_TEST_KEY ].each do |value|
          [ [ valid_preview_env, "preview" ], [ valid_production_env, "production" ] ].each do |env, marker|
            expect {
              described_class.verify!(env: env.merge("REWARD_QR_HMAC_KEY" => value), db_environment: marker)
            }.to raise_error(PlatformMode::ConfigurationError, /REWARD_QR_HMAC_KEY/)
          end
        end
        expect {
          described_class.verify!(env: valid_preview_env.except("REWARD_QR_HMAC_KEY"), db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /Missing required REWARD_QR_HMAC_KEY/)
      end
    end

    context "when the marketing consent key is missing or weak" do
      it "refuses a blank, short, or development-fallback MARKETING_CONSENT_KEY in preview and production" do
        [ "", "   ", "too-short-key", MarketingConsentKey::DEV_TEST_KEY ].each do |value|
          [ [ valid_preview_env, "preview" ], [ valid_production_env, "production" ] ].each do |env, marker|
            expect {
              described_class.verify!(env: env.merge("MARKETING_CONSENT_KEY" => value), db_environment: marker)
            }.to raise_error(PlatformMode::ConfigurationError, /MARKETING_CONSENT_KEY/)
          end
        end
        expect {
          described_class.verify!(env: valid_preview_env.except("MARKETING_CONSENT_KEY"), db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /Missing required MARKETING_CONSENT_KEY/)
      end
    end

    context "with valid preview configuration and matching DB marker" do
      it "passes and returns 'preview'" do
        expect(described_class.verify!(env: valid_preview_env, db_environment: "preview")).to eq("preview")
      end
    end

    context "with valid production configuration and matching DB marker" do
      it "passes and returns 'production'" do
        expect(described_class.verify!(env: valid_production_env, db_environment: "production")).to eq("production")
      end
    end

    context "when PLATFORM_MODE is missing, blank, or invalid" do
      it "raises ConfigurationError when unset" do
        expect {
          described_class.verify!(env: {}, db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /PLATFORM_MODE/)
      end

      it "raises ConfigurationError when blank" do
        expect {
          described_class.verify!(env: valid_preview_env.merge("PLATFORM_MODE" => "   "), db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /PLATFORM_MODE/)
      end

      it "raises ConfigurationError when set to an unrecognized value" do
        expect {
          described_class.verify!(env: valid_preview_env.merge("PLATFORM_MODE" => "staging"), db_environment: "staging")
        }.to raise_error(PlatformMode::ConfigurationError, /PLATFORM_MODE/)
      end
    end

    context "when PLATFORM_MODE=preview has invalid delivery settings" do
      it "raises if OTP_DELIVERY_MODE is unset" do
        env = valid_preview_env.except("OTP_DELIVERY_MODE")
        expect {
          described_class.verify!(env: env, db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /OTP_DELIVERY_MODE=sandbox/)
      end

      it "raises if OTP_DELIVERY_MODE is sms" do
        env = valid_preview_env.merge("OTP_DELIVERY_MODE" => "sms")
        expect {
          described_class.verify!(env: env, db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /OTP_DELIVERY_MODE=sandbox/)
      end

      it "raises if EMAIL_DELIVERY_MODE is live" do
        env = valid_preview_env.merge("EMAIL_DELIVERY_MODE" => "live")
        expect {
          described_class.verify!(env: env, db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /EMAIL_DELIVERY_MODE=sandbox/)
      end

      it "raises if EMAIL_SANDBOX_TO is missing" do
        env = valid_preview_env.except("EMAIL_SANDBOX_TO")
        expect {
          described_class.verify!(env: env, db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /EMAIL_SANDBOX_TO/)
      end

      it "raises if EMAIL_SANDBOX_TO uses a personal gmail address" do
        env = valid_preview_env.merge("EMAIL_SANDBOX_TO" => "person@gmail.com")
        expect {
          described_class.verify!(env: env, db_environment: "preview")
        }.to raise_error(PlatformMode::ConfigurationError, /personal\/consumer email domain/)
      end
    end

    context "when PLATFORM_MODE=production has invalid or sandbox delivery settings" do
      it "raises if OTP_DELIVERY_MODE is unset" do
        env = valid_production_env.except("OTP_DELIVERY_MODE")
        expect {
          described_class.verify!(env: env, db_environment: "production")
        }.to raise_error(PlatformMode::ConfigurationError, /OTP_DELIVERY_MODE=sms/)
      end

      it "raises if OTP_DELIVERY_MODE is sandbox" do
        env = valid_production_env.merge("OTP_DELIVERY_MODE" => "sandbox")
        expect {
          described_class.verify!(env: env, db_environment: "production")
        }.to raise_error(PlatformMode::ConfigurationError, /OTP_DELIVERY_MODE=sms/)
      end

      it "raises if OTP_DELIVERY_MODE is mistyped" do
        env = valid_production_env.merge("OTP_DELIVERY_MODE" => "twilio")
        expect {
          described_class.verify!(env: env, db_environment: "production")
        }.to raise_error(PlatformMode::ConfigurationError, /OTP_DELIVERY_MODE=sms/)
      end

      it "raises if EMAIL_DELIVERY_MODE is unset" do
        env = valid_production_env.except("EMAIL_DELIVERY_MODE")
        expect {
          described_class.verify!(env: env, db_environment: "production")
        }.to raise_error(PlatformMode::ConfigurationError, /EMAIL_DELIVERY_MODE=live/)
      end

      it "raises if EMAIL_DELIVERY_MODE is sandbox" do
        env = valid_production_env.merge("EMAIL_DELIVERY_MODE" => "sandbox")
        expect {
          described_class.verify!(env: env, db_environment: "production")
        }.to raise_error(PlatformMode::ConfigurationError, /EMAIL_DELIVERY_MODE=live/)
      end
    end

    context "when verifying against the Postgres platform_runtime_markers table" do
      before do
        PlatformRuntimeMarker.delete_all
      end

      it "raises when the marker row is missing" do
        expect {
          described_class.verify!(env: valid_preview_env)
        }.to raise_error(PlatformMode::ConfigurationError, /Missing platform_runtime_markers row/)
      end

      it "raises when the marker row does not match PLATFORM_MODE" do
        PlatformRuntimeMarker.ensure!("preview")

        expect {
          described_class.verify!(env: valid_production_env)
        }.to raise_error(PlatformMode::ConfigurationError, /does not match PLATFORM_MODE='production'/)
      end

      it "passes when the marker row matches PLATFORM_MODE" do
        PlatformRuntimeMarker.ensure!("preview")

        expect(described_class.verify!(env: valid_preview_env)).to eq("preview")
      end

      it "enforces the single-row singleton_guard constraint at the database level" do
        PlatformRuntimeMarker.ensure!("preview")

        expect {
          PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
        }.to raise_error(ActiveRecord::RecordNotUnique)

        expect {
          ActiveRecord::Base.connection.execute(
            "INSERT INTO platform_runtime_markers (singleton_guard, platform_environment, created_at, updated_at) " \
            "VALUES (false, 'preview', NOW(), NOW())"
          )
        }.to raise_error(ActiveRecord::StatementInvalid)
      end
    end
  end

  describe ".skip_db_check_for_rake?" do
    let(:fake_rake_app) { double("RakeApplication", top_level_tasks: tasks) }

    before do
      allow(Rake).to receive(:application).and_return(fake_rake_app)
    end

    context "when no rake tasks are active (normal server/worker boot)" do
      let(:tasks) { [] }

      it "returns false" do
        expect(described_class.skip_db_check_for_rake?).to be(false)
      end
    end

    context "when running db:migrate only" do
      let(:tasks) { [ "db:migrate" ] }

      it "returns true" do
        expect(described_class.skip_db_check_for_rake?).to be(true)
      end
    end

    context "when running db:migrate and platform:init_marker" do
      let(:tasks) { [ "db:migrate", "platform:init_marker" ] }

      it "returns true" do
        expect(described_class.skip_db_check_for_rake?).to be(true)
      end
    end

    context "when mixing db:migrate with db:seed" do
      let(:tasks) { [ "db:migrate", "db:seed" ] }

      it "returns false" do
        expect(described_class.skip_db_check_for_rake?).to be(false)
      end
    end
  end

  describe "Rails boot initializer enforcement (subprocess)" do
    def run_rails_boot(extra_env)
      env = {
        "RAILS_ENV" => "test",
        "PLATFORM_MODE_ENFORCE" => "true",
        "PLATFORM_MODE" => nil,
        "OTP_DELIVERY_MODE" => nil,
        "EMAIL_DELIVERY_MODE" => nil,
        "EMAIL_SANDBOX_TO" => nil
      }.merge(extra_env)

      Open3.capture3(env, "bundle", "exec", "rails", "runner", "puts :ok", chdir: Rails.root.to_s)
    end

    it "aborts startup when PLATFORM_MODE is unset" do
      stdout, stderr, status = run_rails_boot({})
      combined = "#{stdout}\n#{stderr}"

      expect(status.success?).to be(false)
      expect(combined).to match(/Invalid or missing PLATFORM_MODE/)
    end

    it "aborts startup when PLATFORM_MODE=production is paired with OTP_DELIVERY_MODE=sandbox" do
      stdout, stderr, status = run_rails_boot(
        "PLATFORM_MODE" => "production",
        "OTP_DELIVERY_MODE" => "sandbox",
        "EMAIL_DELIVERY_MODE" => "live"
      )
      combined = "#{stdout}\n#{stderr}"

      expect(status.success?).to be(false)
      expect(combined).to match(/PLATFORM_MODE=production requires OTP_DELIVERY_MODE=sms/)
    end

    it "aborts startup in preview when REWARD_QR_HMAC_KEY is unset" do
      stdout, stderr, status = run_rails_boot(
        "PLATFORM_MODE" => "preview",
        "OTP_DELIVERY_MODE" => "sandbox",
        "EMAIL_DELIVERY_MODE" => "sandbox",
        "EMAIL_SANDBOX_TO" => "admin@shimizu-technology.com",
        "ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY" => "spec-primary-key-32-chars-minimum",
        "ACTIVE_RECORD_ENCRYPTION_DETERMINISTIC_KEY" => "spec-deterministic-key-32-chars!!",
        "ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT" => "spec-derivation-salt-32-chars-ok!",
        "REWARD_QR_HMAC_KEY" => nil,
        "MARKETING_CONSENT_KEY" => "spec-marketing-consent-key-32-chars-min"
      )
      combined = "#{stdout}\n#{stderr}"

      expect(status.success?).to be(false)
      expect(combined).to match(/Missing required REWARD_QR_HMAC_KEY/)
    end
  end

  # p2.08: the preview-wipe stop fails closed. Both signals must be exactly preview, development or
  # test; everything else refuses.
  describe ".refuse_production!" do
    # Preview and production markers can't be deleted once written, so each one lives only inside a
    # rolled-back savepoint.
    def with_marker(environment)
      ActiveRecord::Base.transaction(requires_new: true) do
        PlatformRuntimeMarker.delete_all
        PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: environment) if environment
        yield
        raise ActiveRecord::Rollback
      end
    end

    def refuse(env)
      described_class.refuse_production!("a spec wipe", env: env)
    end

    it "allows only when the mode and the marker are both preview, development or test" do
      %w[preview development test].each do |marker|
        with_marker(marker) do
          %w[preview development test].each { |mode| expect(refuse("PLATFORM_MODE" => mode)).to be_nil }
        end
      end
    end

    it "refuses production on either side" do
      with_marker("preview") do
        expect { refuse("PLATFORM_MODE" => "production") }.to raise_error(described_class::ProductionRefusalError, /PLATFORM_MODE="production"/)
      end
      with_marker("production") do
        expect { refuse("PLATFORM_MODE" => "preview") }.to raise_error(described_class::ProductionRefusalError, /platform_runtime_markers="production"/)
      end
    end

    it "refuses an uppercase, mistyped or unknown PLATFORM_MODE instead of letting it through" do
      with_marker("preview") do
        %w[PRODUCTION Production prod producton Preview staging].each do |mode|
          expect { refuse("PLATFORM_MODE" => mode) }
            .to raise_error(described_class::ProductionRefusalError, /PLATFORM_MODE=#{Regexp.escape(mode.inspect)}/), "expected #{mode.inspect} to be refused"
        end
      end
    end

    it "treats an unset PLATFORM_MODE as the Rails environment: refused in production, allowed in test" do
      with_marker("test") do
        [ {}, { "PLATFORM_MODE" => nil }, { "PLATFORM_MODE" => "  " } ].each do |env|
          expect(refuse(env)).to be_nil # Rails.env is test here
          allow(Rails).to receive(:env).and_return(ActiveSupport::EnvironmentInquirer.new("production"))
          expect { refuse(env) }.to raise_error(described_class::ProductionRefusalError, /PLATFORM_MODE="production"/)
          allow(Rails).to receive(:env).and_call_original
        end
      end
    end

    it "refuses when the database has no marker" do
      with_marker(nil) do
        %w[preview test].each do |mode|
          expect { refuse("PLATFORM_MODE" => mode) }.to raise_error(described_class::ProductionRefusalError, /platform_runtime_markers=nil/)
        end
      end
    end
  end
end
