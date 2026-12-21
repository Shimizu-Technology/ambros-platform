require "rails_helper"
require Rails.root.join("db/migrate/20261221090000_add_pickup_slots_to_stores")

RSpec.describe AddPickupSlotsToStores do
  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  ensure
    PickupStore.reset_column_information
  end

  # Reloads after migrate(:up) prepare statements against the temporary column order.
  # Reset again before rollback so neither those plans nor the model's columns leak.
  after { PickupStore.reset_column_information }

  it "converts exact notices, preserves the three choices for other stores and validates both checks" do
    legacy = shop_store!(slug: "legacy-notice")
    legacy.update!(hours_text: "Pickups 2 – 4 PM")
    other = shop_store!(slug: "unstructured-notice")
    other.update!(hours_text: "Ask at counter")
    migrate(:down)
    expect(PickupStore.column_names).not_to include("pickup_slots")
    migrate(:up)
    expect(legacy.reload.pickup_slots).to eq([ { "start" => "14:00", "end" => "16:00" } ])
    expect(other.reload.pickup_windows.pluck(:id)).to eq(%w[am mid pm])
    { pickup_stores: described_class::SLOT_CHECK, reward_redemptions: described_class::WINDOW_CHECK }.each do |table, name|
      check = ActiveRecord::Base.connection.check_constraints(table).find { |candidate| candidate.name == name }
      expect(check).to be_validated
    end
  end

  it "refuses rollback while preserving both the booking and the ability to book custom hours" do
    store = shop_store!
    store.update!(pickup_slots: [ { start: "14:00", end: "16:00" } ])
    member = create_active_member!(demo_phone(74))
    grant_points!(member, 100)
    item = shop_item!
    book = lambda do
      RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                   pickup_date: next_pickup_date(store).iso8601, pickup_window: "1400-1600").redemption
    end
    first = book.call
    expect { migrate(:down) }.to raise_error(ActiveRecord::StatementInvalid, /reward_redemptions_valid_window_legacy/)
    expect(first.reload.pickup_window).to eq("1400-1600")
    expect(store.reload.pickup_windows.pluck(:id)).to eq([ "1400-1600" ])
    expect(book.call.id).not_to eq(first.id)
  end

  it "ignores malformed time ids and dates" do
    [ nil, 12, [], "hello", "1500-1400" ].each do |id|
      expect(RewardRedemption.window_times(id)).to be_nil
      expect(RewardRedemption.window_ends_at(Date.current, id)).to be_nil
    end
    expect(RewardRedemption.window_ends_at(nil, "am")).to be_nil
    expect(RewardRedemption.window_ends_at("tomorrow", "am")).to be_nil
  end
end
