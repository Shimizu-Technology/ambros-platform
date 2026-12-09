require "rails_helper"

RSpec.describe PreviewPiiPurgeJob, "Rewards consumer rows" do
  def create_account(phone:, created_at:)
    now = Time.current
    account = ConsumerAccount.create!(
      phone_e164: phone, email: "purge@example.test",
      age_verified_at: now, exclusion_attested_at: now, residency_attested_at: now
    )
    account.consumer_otp_challenges.create!(
      phone_e164: phone, purpose: "signup", delivery_mode: "sandbox",
      code_hash: ConsumerOtpChallenge.digest_code("123456"), expires_at: now + 10.minutes
    )
    ConsumerTokens.issue!(account)
    account.update_columns(created_at: created_at)
    account.consumer_otp_challenges.update_all(created_at: created_at)
    account
  end

  let!(:old_account) { create_account(phone: demo_phone(1), created_at: 20.days.ago) }
  let!(:recent_account) { create_account(phone: demo_phone(2), created_at: 2.days.ago) }
  let!(:old_guard) do
    ConsumerPhoneGuard.create!(phone_digest: ConsumerPhone.digest(demo_phone(1))).tap { |g| g.update_columns(updated_at: 20.days.ago) }
  end
  let!(:recent_guard) do
    ConsumerPhoneGuard.create!(phone_digest: ConsumerPhone.digest(demo_phone(2))).tap { |g| g.update_columns(updated_at: 2.days.ago) }
  end

  it "purges >14d consumer accounts with their challenges and sessions and keeps recent ones" do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")

    result = described_class.perform_now(cutoff: 14.days.ago, env: { "PLATFORM_MODE" => "preview" })

    expect(result).to include(purged_consumer_accounts_count: 1, purged_consumer_otp_challenges_count: 1)
    expect(ConsumerPhoneGuard.exists?(old_guard.id)).to be(false)
    expect(ConsumerPhoneGuard.exists?(recent_guard.id)).to be(true)
    expect(ConsumerAccount.exists?(old_account.id)).to be(false)
    expect(ConsumerSession.where(consumer_account_id: old_account.id)).to be_empty
    expect(ConsumerAccount.exists?(recent_account.id)).to be(true)
    expect(ConsumerOtpChallenge.where(consumer_account_id: recent_account.id).count).to eq(1)
    expect(ConsumerSession.where(consumer_account_id: recent_account.id).count).to eq(1)

    described_class.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" })
    expect(consumer_row_counts).to eq(accounts: 0, challenges: 0, sessions: 0, refresh_tokens: 0, phone_guards: 0)
  end

  it "refuses and deletes nothing when PLATFORM_MODE=production" do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")

    expect { described_class.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "production" }) }
      .to raise_error(described_class::PreviewOnlyOperationError)
    expect(ConsumerAccount.count).to eq(2)
  end
  describe "Rewards ledger, QR codes and batches" do
    let(:batch_and_tokens) { create_qr_batch!(points: 20) }

    before do
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
      old_account.update_columns(status: "active", phone_verified_at: Time.current)
      recent_account.update_columns(status: "active", phone_verified_at: Time.current)
      tokens = batch_and_tokens.last
      RewardQrClaim.call(account: old_account.reload, raw_code: tokens[0])
      RewardQrClaim.call(account: recent_account.reload, raw_code: tokens[1])
    end

    it "removes the purged accounts' ledger entries, keeps their cards claimed, and keeps recent members' points" do
      result = described_class.perform_now(cutoff: 14.days.ago, env: { "PLATFORM_MODE" => "preview" })

      expect(result).to include(purged_reward_ledger_entries_count: 1, purged_reward_qr_codes_count: 0, purged_reward_qr_batches_count: 0)
      expect(RewardLedgerEntry.where(consumer_account_id: old_account.id)).to be_empty
      expect(RewardLedgerEntry.balance_for(recent_account.id)).to eq(20)

      old_card = RewardQrCode.find_by_token(batch_and_tokens.last[0])
      expect(old_card.claimed_by_consumer_id).to be_nil
      expect(old_card.claimed_at).to be_present # never claimable again
      expect(AuditLog.where(action: "preview.pii_purged").last.metadata_json).to include("purged_reward_ledger_entries_count" => 1)
    end

    it "wipes every ledger entry, code and batch on a full purge" do
      result = described_class.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" })

      expect(result).to include(purged_reward_ledger_entries_count: 2, purged_reward_qr_codes_count: 3, purged_reward_qr_batches_count: 1)
      expect(RewardLedgerEntry.count + RewardQrCode.count + RewardQrBatch.count).to eq(0)
    end

    it "deletes no ledger entry when refused outside preview" do
      expect { described_class.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "production" }) }
        .to raise_error(described_class::PreviewOnlyOperationError)
      expect(RewardLedgerEntry.count).to eq(2)
    end
  end
end
