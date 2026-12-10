require "rails_helper"

# Slice R6: closing a Rewards account cancels its waiting pickups through the one refund path, so
# the points come back once and each item goes back in stock instead of being held until expiry.
RSpec.describe ConsumerAccountClosure do
  let!(:store) { shop_store!(slug: "spec-closure-store") }
  let!(:hat) { shop_item!(slug: "spec-closure-hat", points: 20, stock: 5) }
  let!(:tee) { shop_item!(slug: "spec-closure-tee", points: 30, stock: 5) }
  let!(:drawing) { shop_item!(slug: "spec-closure-drawing", kind: "raffle", points: 10, stock: 1, draw_at: 10.days.from_now) }
  let!(:member) { create_active_member!(demo_phone(51)) }

  before { grant_points!(member, 100) }

  def book(item)
    RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store).iso8601, pickup_window: "am").redemption
  end

  it "cancels and refunds every waiting pickup, and leaves handed-over pickups and drawing entries alone" do
    waiting = [ book(hat), book(tee) ]
    handed_over = book(hat)
    handed_over.update_columns(status: "fulfilled", id_checked_at: Time.current)
    entry = RewardRedemptionCreator.call(account: member, item_ref: drawing.slug, entries: 1).redemption
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(100 - 20 - 30 - 20 - 10)
    expect([ hat.reload.stock_qty, tee.reload.stock_qty ]).to eq([ 3, 4 ])

    expect(described_class.call(account: member, request_id: "req-closure")).to eq(:closed)

    waiting.each do |redemption|
      expect(redemption.reload).to have_attributes(status: "cancelled", cancel_source: "consumer",
                                                   cancelled_by_staff_user_id: nil)
      expect(redemption.cancelled_at).to be_present
      expect(redemption.refunded_ledger_entry_id).to be_present
    end
    expect(RewardLedgerEntry.where(consumer_account_id: member.id, entry_kind: "redemption_refund").count).to eq(2)
    # Only the two waiting pickups came back: 20 + 30.
    expect(RewardLedgerEntry.balance_for(member.id)).to eq(100 - 20 - 10)
    expect([ hat.reload.stock_qty, tee.reload.stock_qty ]).to eq([ 4, 5 ])
    expect(handed_over.reload.status).to eq("fulfilled")
    expect(entry.reload.status).to eq("entered")

    expect(AuditLog.where(action: "reward_redemption.cancelled", target_type: "RewardRedemption",
                          target_id: waiting.map { |r| r.id.to_s }).pluck(:actor_role)).to all(eq("consumer"))
    closed = AuditLog.find_by!(action: "consumer.account_closed", target_id: member.id.to_s)
    expect(closed.metadata_json).to eq("cancelled_pickups" => 2)
    expect(AuditLogPresenter.present([ closed ]).first[:summary]).to eq(
      "A Rewards member closed their account and cancelled 2 waiting pickups (points returned)"
    )
    expect(member.reload).to be_closed
  end

  it "does nothing the second time: no second refund, no second stock back" do
    book(hat)
    described_class.call(account: member)
    expect(described_class.call(account: member)).to eq(:already_closed)
    expect(RewardLedgerEntry.where(consumer_account_id: member.id, entry_kind: "redemption_refund").count).to eq(1)
    expect(hat.reload.stock_qty).to eq(5)
  end

  it "rolls the whole closure back if a pickup can't be refunded, so nothing is left half done" do
    book(hat)
    allow(RewardRedemptionRefund).to receive(:cancel!).and_raise(RewardRedemptionError.new(:not_pending))
    expect { described_class.call(account: member) }.to raise_error(RewardRedemptionError)
    expect(member.reload).not_to be_closed
    expect(member.phone_e164).to be_present
  end
end
