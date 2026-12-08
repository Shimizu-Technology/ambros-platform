require "rails_helper"

RSpec.describe PlatformMode do
  describe ".verify!" do
    let(:valid_preview_env) do
      {
        "PLATFORM_MODE" => "preview",
        "OTP_DELIVERY_MODE" => "sandbox",
        "EMAIL_DELIVERY_MODE" => "sandbox",
        "EMAIL_SANDBOX_TO" => "admin@shimizu-technology.com"
      }
    end

    let(:valid_production_env) do
      {
        "PLATFORM_MODE" => "production",
        "OTP_DELIVERY_MODE" => "sms",
        "EMAIL_DELIVERY_MODE" => "live"
      }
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
end
