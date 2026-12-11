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

  it "purges the purged accounts' consent rows in preview, keeps recent members', and a full wipe takes all" do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
    [ old_account, recent_account ].each do |account|
      ConsentEvent.create!(channel: "sms", action: "opt_out", source: "preferences", consumer_account_id: account.id,
                           contact_hmac: ConsentEvent.contact_hmac("sms", account.phone_e164), occurred_at: Time.current)
    end

    result = described_class.perform_now(cutoff: 14.days.ago, env: { "PLATFORM_MODE" => "preview" })
    expect(result).to include(purged_consent_events_count: 1)
    expect(ConsentEvent.where(consumer_account_id: old_account.id)).to be_empty
    expect(ConsentEvent.where(consumer_account_id: recent_account.id).count).to eq(1)
    expect(AuditLog.where(action: "preview.pii_purged").last.metadata_json).to include("purged_consent_events_count" => 1)

    described_class.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" })
    expect(ConsentEvent.count).to eq(0)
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

    it "removes the purged accounts' ledger entries and resets their cards, and keeps recent members' points" do
      result = described_class.perform_now(cutoff: 14.days.ago, env: { "PLATFORM_MODE" => "preview" })

      expect(result).to include(purged_reward_ledger_entries_count: 1, reset_reward_qr_codes_count: 1)
      expect(RewardLedgerEntry.where(consumer_account_id: old_account.id)).to be_empty
      expect(RewardLedgerEntry.balance_for(recent_account.id)).to eq(20)

      old_card = RewardQrCode.find_by_token(batch_and_tokens.last[0])
      expect(old_card).to have_attributes(claimed_by_consumer_id: nil, claimed_at: nil)
      recent_card = RewardQrCode.find_by_token(batch_and_tokens.last[1])
      expect(recent_card).to have_attributes(claimed_by_consumer_id: recent_account.id)
      expect(AuditLog.where(action: "preview.pii_purged").last.metadata_json)
        .to include("purged_reward_ledger_entries_count" => 1, "reset_reward_qr_codes_count" => 1)
    end

    it "lets the same printed card earn again for a new demo account after the purge" do
      described_class.perform_now(cutoff: 14.days.ago, env: { "PLATFORM_MODE" => "preview" })

      new_demo = create_active_member!(demo_phone(3))
      result = RewardQrClaim.call(account: new_demo, raw_code: batch_and_tokens.last[0])
      expect(result).to have_attributes(replayed: false, points_earned: 20, balance: 20)
      expect(RewardLedgerEntry.where(consumer_account_id: new_demo.id).count).to eq(1)
      expect(RewardQrCode.find_by_token(batch_and_tokens.last[0]).claimed_by_consumer_id).to eq(new_demo.id)
    end

    it "resets every claimed card on a full purge and keeps the batches and codes" do
      result = described_class.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" })

      expect(result).to include(purged_reward_ledger_entries_count: 2, reset_reward_qr_codes_count: 2)
      expect(RewardLedgerEntry.count).to eq(0)
      expect(RewardQrBatch.count).to eq(1)
      expect(RewardQrCode.count).to eq(3)
      expect(RewardQrCode.where.not(claimed_at: nil)).to be_empty

      batch_and_tokens.last.each_with_index do |token, i|
        account = create_active_member!(demo_phone(10 + i))
        expect(RewardQrClaim.call(account: account, raw_code: token).replayed).to be(false)
      end
    end

    it "deletes no ledger entry and resets no card when refused outside preview" do
      expect { described_class.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "production" }) }
        .to raise_error(described_class::PreviewOnlyOperationError)
      expect(RewardLedgerEntry.count).to eq(2)
      expect(RewardQrCode.where.not(claimed_at: nil).count).to eq(2)
    end
  end

  # p2.06 keeps the purge working once members have shop redemptions (p2.08 extends the cascade):
  # a still-pending pickup gives its item back, and the redemptions and their ledger rows go.
  describe "Rewards shop redemptions" do
    it "restores stock for purged pending pickups and deletes the redemptions with their ledger rows" do
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
      store = shop_store!(slug: "spec-purge-store")
      item = shop_item!(slug: "spec-purge-hat", points: 20, stock: 5)
      member = create_active_member!(demo_phone(5))
      grant_points!(member, 100)
      book = lambda do
        RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                     pickup_date: next_pickup_date(store).iso8601, pickup_window: "am").redemption
      end
      book.call
      cancelled = book.call
      RewardRedemptionRefund.cancel!(redemption: cancelled, source: "consumer")
      expect(item.reload.stock_qty).to eq(4)

      described_class.perform_now(purge_all: true, env: { "PLATFORM_MODE" => "preview" })

      expect(item.reload.stock_qty).to eq(5)
      expect(RewardRedemption.where(consumer_account_id: member.id)).to be_empty
      expect(RewardLedgerEntry.where(consumer_account_id: member.id)).to be_empty
      expect(ConsumerAccount.exists?(member.id)).to be(false)
    end
  end
end
