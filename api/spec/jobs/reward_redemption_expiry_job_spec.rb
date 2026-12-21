require "rails_helper"

# p2.06: a pickup still pending 7 days after its window ended expires: one refund ledger entry, the
# item back in stock (+1). Idempotent; never touches cancelled, fulfilled or not-yet-due pickups.
# Slice R4: that is the default "refund" rule for missed visits (today's behavior); under the
# optional "hold" rule nothing expires on its own (staff rebook the visit or close it).
RSpec.describe RewardRedemptionExpiryJob do
  let!(:store) { shop_store!(slug: "spec-expiry-store") }
  let!(:item) { shop_item!(slug: "spec-expiry-hat", points: 30, stock: 5) }
  let!(:member) { create_active_member!(demo_phone(21)) }

  before { grant_points!(member, 100) }

  def book(now:)
    date = next_pickup_date(store, from: now)
    RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: date.iso8601, pickup_window: "pm", now: now).redemption
  end

  it "expires and refunds by default, with no visit rules configured (today's behavior)" do
    expect(StoreVisitRules.current.missed_policy).to eq("refund")
    redemption = book(now: 12.days.ago)

    expect(described_class.perform_now).to eq(expired: 1)
    expect(redemption.reload.status).to eq("expired")
    expect(balance_of(member)).to eq(100)
    expect(item.reload.stock_qty).to eq(5)
  end

  it "honors a switch to the hold rule saved while the expiry waited for the pickup's lock" do
    redemption = book(now: 12.days.ago)
    switched = ActiveSupport::Notifications.subscribe(RewardRedemptionRefund::BEFORE_LOCK_EVENT) do
      visit_rules!(missed_policy: "hold")
    end
    expect(RewardRedemptionRefund.expire!(redemption: redemption)).to be_nil
    expect(redemption.reload.status).to eq("pending_pickup")
    expect(balance_of(member)).to eq(70)
  ensure
    ActiveSupport::Notifications.unsubscribe(switched) if switched
  end

  it "holds a missed visit's points under the hold rule: nothing expires, nothing is refunded" do
    visit_rules!(missed_policy: "hold")
    redemption = book(now: 12.days.ago)
    expect(redemption.expires_at).to be < Time.current

    expect(described_class.perform_now).to eq(expired: 0, held: true)
    expect(RewardRedemptionRefund.expire!(redemption: redemption)).to be_nil
    expect(redemption.reload.status).to eq("pending_pickup")
    expect(balance_of(member)).to eq(70)
    expect(item.reload.stock_qty).to eq(4)
    # Scoped to this pickup: audit rows are append-only, and the concurrency specs commit
    # "expired" rows of their own (under the refund rule) that stay in the test database.
    expect(AuditLog.where(action: "reward_redemption.expired", target_id: redemption.id.to_s)).to be_empty
    expect(RewardLedgerEntry.where(reward_redemption_id: redemption.id, entry_kind: "redemption_refund")).to be_empty
  end

  it "expires a pickup exactly when expires_at (window end + 7 days) passes, refunding once and restoring stock" do
    visit_rules!(missed_policy: "refund")
    redemption = book(now: Time.current)
    expect(item.reload.stock_qty).to eq(4)

    expect(described_class.perform_now(now: redemption.expires_at - 1.second)).to eq(expired: 0)
    expect(redemption.reload.status).to eq("pending_pickup")

    expect(described_class.perform_now(now: redemption.expires_at)).to eq(expired: 1)
    expect(redemption.reload).to have_attributes(status: "expired", expired_at: be_present)
    expect(item.reload.stock_qty).to eq(5)
    expect(balance_of(member)).to eq(100)
    refund = RewardLedgerEntry.find_by!(reward_redemption_id: redemption.id, entry_kind: "redemption_refund")
    expect(refund.delta_points).to eq(30)
    expect(redemption.refunded_ledger_entry_id).to eq(refund.id)
    expect(AuditLog.where(action: "reward_redemption.expired", target_id: redemption.id.to_s).count).to eq(1)

    expect(described_class.perform_now(now: redemption.expires_at + 1.day)).to eq(expired: 0)
    expect(RewardLedgerEntry.where(reward_redemption_id: redemption.id, entry_kind: "redemption_refund").count).to eq(1)
    expect(item.reload.stock_qty).to eq(5)
  end

  it "leaves cancelled pickups alone, and a member's cancel after expiry gets 409" do
    visit_rules!(missed_policy: "refund")
    cancelled = book(now: 12.days.ago)
    RewardRedemptionRefund.cancel!(redemption: cancelled, source: "consumer")
    expired = book(now: 12.days.ago)

    expect(described_class.perform_now).to eq(expired: 1)
    expect(cancelled.reload.status).to eq("cancelled")
    expect(expired.reload.status).to eq("expired")
    expect(item.reload.stock_qty).to eq(5)

    expect { RewardRedemptionRefund.cancel!(redemption: expired, source: "consumer") }
      .to raise_error(RewardRedemptionError) { |e| expect([ e.code, e.status ]).to eq([ "not_pending", :conflict ]) }
    expect(balance_of(member)).to eq(100)
  end
end
