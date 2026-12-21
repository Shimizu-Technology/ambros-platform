require "rails_helper"
require "rake"

RSpec.describe ConsumerAuthRetentionJob do
  let(:now) { Time.utc(2026, 12, 20, 12, 0, 0) }

  def account_for(suffix)
    ConsumerAccount.create!(
      phone_e164: demo_phone(suffix), age_verified_at: now - 30.days,
      exclusion_attested_at: now - 30.days, residency_attested_at: now - 30.days
    )
  end

  def session_for(account, label, refresh_expires_at:, revoked_at: nil)
    session = account.consumer_sessions.create!(
      public_id: "session-#{label}", refresh_expires_at: refresh_expires_at,
      absolute_expires_at: refresh_expires_at + 1.day, revoked_at: revoked_at
    )
    session.consumer_refresh_tokens.create!(token_digest: "digest-#{label}", generation: 1)
    session
  end

  def challenge_for(account, expires_at:, consumed_at: nil)
    account.consumer_otp_challenges.create!(
      phone_e164: account.phone_e164, purpose: "sign_in", delivery_mode: "sandbox",
      code_hash: ConsumerOtpChallenge.digest_code("123456"), expires_at: expires_at, consumed_at: consumed_at
    )
  end

  def guard(label, updated_at:, locked_until: nil)
    row = ConsumerPhoneGuard.create!(phone_digest: "guard-#{label}", locked_until: locked_until)
    row.update_columns(updated_at: updated_at)
    row
  end

  it "prunes only dead sessions (with their refresh tokens), old challenges and idle unlocked guards" do
    account = account_for(1)
    old_revoked = session_for(account, "old-revoked", refresh_expires_at: now + 10.days, revoked_at: now - 8.days)
    old_expired = session_for(account, "old-expired", refresh_expires_at: now - 8.days)
    recent_revoked = session_for(account, "recent-revoked", refresh_expires_at: now + 10.days, revoked_at: now - 1.day)
    live = session_for(account, "live", refresh_expires_at: now + 20.days)

    old_expired_code = challenge_for(account, expires_at: now - 8.days)
    old_consumed_code = challenge_for(account, expires_at: now - 1.day, consumed_at: now - 8.days)
    recent_code = challenge_for(account, expires_at: now - 1.day)
    live_code = challenge_for(account, expires_at: now + 5.minutes)

    idle_guard = guard("idle", updated_at: now - 8.days)
    idle_but_locked = guard("locked", updated_at: now - 8.days, locked_until: now + 5.minutes)
    fresh_guard = guard("fresh", updated_at: now - 1.day)

    result = described_class.perform_now(now: now)

    expect(result).to eq(sessions: 2, otp_challenges: 2, phone_guards: 1, email_guards: 0, pending_accounts: 0,
                         sms_deliveries: 0, sms_inbound_messages: 0)
    expect(ConsumerSession.where(id: [ old_revoked.id, old_expired.id ])).to be_empty
    expect(ConsumerRefreshToken.where(consumer_session_id: [ old_revoked.id, old_expired.id ])).to be_empty
    expect(ConsumerSession.where(id: [ recent_revoked.id, live.id ]).count).to eq(2)
    expect(ConsumerRefreshToken.where(consumer_session_id: live.id).count).to eq(1)

    expect(ConsumerOtpChallenge.where(id: [ old_expired_code.id, old_consumed_code.id ])).to be_empty
    expect(ConsumerOtpChallenge.where(id: [ recent_code.id, live_code.id ]).count).to eq(2)

    expect(ConsumerPhoneGuard.exists?(idle_guard.id)).to be(false)
    expect(ConsumerPhoneGuard.where(id: [ idle_but_locked.id, fresh_guard.id ]).count).to eq(2)

    expect(ConsumerAccount.exists?(account.id)).to be(true)
  end

  it "runs in production mode (no preview-only refusal)" do
    stub_env("PLATFORM_MODE" => "production")
    account = account_for(2)
    session_for(account, "prod-dead", refresh_expires_at: now - 30.days)

    expect(described_class.perform_now(now: now)).to include(sessions: 1)
  end

  # The SKIP LOCKED behavior is proven with two real connections in
  # spec/concurrency/consumer_auth_races_spec.rb ("retention skips a row another connection has locked").

  it "is scheduled by Solid Queue in both preview and production (outside the preview-only gate)" do
    with_solid_queue_adapter do
      %w[preview production].each do |mode|
        allow(ENV).to receive(:[]).and_call_original
        allow(ENV).to receive(:[]).with("PLATFORM_MODE").and_return(mode)
        allow(Rails).to receive(:env).and_return(ActiveSupport::EnvironmentInquirer.new("production"))
        config = SolidQueue::Configuration.new(mode: :async, standalone: false)
        scheduler = config.configured_processes.find { |process| process.kind == :scheduler }
        tasks = scheduler.attributes[:recurring_tasks].index_by(&:key)

        expect(tasks).to have_key("consumer_auth_retention")
        expect(tasks["consumer_auth_retention"].class_name).to eq("ConsumerAuthRetentionJob")
        expect(tasks.key?("preview_pii_purge")).to eq(mode == "preview")
      ensure
        allow(Rails).to receive(:env).and_call_original
      end
    end
  end

  it "is scheduled daily in config/recurring.yml and has a rake entry point" do
    schedule = YAML.safe_load(Rails.root.join("config/recurring.yml").read, aliases: true)
    expect(schedule.dig("production", "consumer_auth_retention")).to include(
      "class" => "ConsumerAuthRetentionJob", "schedule" => "every day at 5am"
    )

    previous_app = Rake.application
    Rake.application = Rake::Application.new
    Rake.application.rake_require("tasks/consumer", [ Rails.root.join("lib").to_s ])
    Rake::Task.define_task(:environment)

    expect { Rake::Task["consumer:prune_auth_records"].invoke }
      .to output(/Consumer auth retention complete: sessions=\d+ otp_challenges=\d+ phone_guards=\d+/).to_stdout
  ensure
    Rake.application = previous_app
  end

  describe "pending signups (Neon r2 SF-1)" do
    def pending!(email, at:)
      travel_to(at) do
        ConsumerAccount.create!(email: email, status: "pending_verification", age_verified_at: at,
                                exclusion_attested_at: at, residency_attested_at: at)
      end
    end

    it "removes a signup whose code was never entered after a day, and keeps fresh and active ones" do
      now = Time.current
      stale = pending!("stale@example.test", at: now - 2.days)
      fresh = pending!("fresh@example.test", at: now - 1.hour)
      active = create_active_member!(demo_phone(40))
      active.update_columns(updated_at: now - 30.days)

      mid_signup = pending!("mid@example.test", at: now - 2.days)
      mid_signup.consumer_otp_challenges.create!(
        channel: "email", email_digest: mid_signup.email_digest, purpose: "signup", delivery_mode: "email",
        code_hash: ConsumerOtpChallenge.digest_code("123456"), expires_at: now + 5.minutes
      )

      result = described_class.perform_now(now: now)

      expect(result[:pending_accounts]).to eq(1)
      expect(ConsumerAccount.exists?(mid_signup.id)).to be(true)
      expect(ConsumerAccount.exists?(stale.id)).to be(false)
      expect(ConsumerAccount.exists?(fresh.id)).to be(true)
      expect(ConsumerAccount.exists?(active.id)).to be(true)
    end
  end
end
