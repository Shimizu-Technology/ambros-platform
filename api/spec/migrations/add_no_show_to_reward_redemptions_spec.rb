require "rails_helper"
require Rails.root.join("db/migrate/20261211040000_add_no_show_to_reward_redemptions")

# p2.07: rolling the no-show migration back keeps every pickup (a no-show becomes the staff cancel
# it is equivalent to, its refund already made), and migrating up again restores the checks. DDL is
# transactional in PostgreSQL, so the example's transaction restores the schema afterwards.
RSpec.describe AddNoShowToRewardRedemptions do
  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  def connection
    ActiveRecord::Base.connection
  end

  after { RewardRedemption.reset_column_information }

  it "turns a no-show into a staff cancel on the way down, and enforces the new checks on the way up" do
    store = shop_store!(slug: "spec-migration-store")
    item = shop_item!(slug: "spec-migration-hat", points: 30, stock: 3)
    member = create_active_member!(demo_phone(70))
    grant_points!(member, 100)
    redemption = RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                              pickup_date: next_pickup_date(store, from: 3.days.ago).iso8601,
                                              pickup_window: "am", now: 3.days.ago).redemption
    staff = staff_with_roles!([ "pickup-staff", { store: store } ])
    RewardPickupDesk.no_show!(redemption: redemption, staff_user: staff, action_key: "migration-key")
    no_show_at = redemption.reload.no_show_at

    migrate(:down)
    row = connection.select_one("SELECT status, cancel_source, cancelled_at, cancelled_by_staff_user_id FROM reward_redemptions WHERE id = #{redemption.id}")
    expect(row).to include("status" => "cancelled", "cancel_source" => "staff", "cancelled_by_staff_user_id" => staff.id)
    expect(row["cancelled_at"]).to be_within(1.second).of(no_show_at)
    expect(connection.column_exists?(:reward_redemptions, :no_show_at)).to be(false)

    migrate(:up)
    expect do
      connection.transaction(requires_new: true) do
        connection.execute("UPDATE reward_redemptions SET status = 'no_show' WHERE id = #{redemption.id}")
      end
    end.to raise_error(ActiveRecord::StatementInvalid, /reward_redemptions_no_show_at_present/)
    expect do
      connection.transaction(requires_new: true) do
        connection.execute("UPDATE reward_redemptions SET status = 'fulfilled' WHERE id = #{redemption.id}")
      end
    end.to raise_error(ActiveRecord::StatementInvalid, /reward_redemptions_fulfilled_id_checked/)
  end

  it "migrates up over a legacy fulfilled pickup with no ID-check time, and checks every new write" do
    store = shop_store!(slug: "spec-migration-legacy")
    item = shop_item!(slug: "spec-migration-legacy-hat", points: 30, stock: 3)
    member = create_active_member!(demo_phone(71))
    grant_points!(member, 100)
    redemption = RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                              pickup_date: next_pickup_date(store).iso8601, pickup_window: "am").redemption

    migrate(:down)
    connection.execute("UPDATE reward_redemptions SET status = 'fulfilled', id_checked_at = NULL WHERE id = #{redemption.id}")

    expect { migrate(:up) }.not_to raise_error
    expect(connection.select_value("SELECT status FROM reward_redemptions WHERE id = #{redemption.id}")).to eq("fulfilled")
    expect do
      connection.transaction(requires_new: true) do
        connection.execute("UPDATE reward_redemptions SET updated_at = now() WHERE id = #{redemption.id}")
      end
    end.to raise_error(ActiveRecord::StatementInvalid, /reward_redemptions_fulfilled_id_checked/)
    expect(connection.index_exists?(:audit_logs, %i[actor_staff_user_id action created_at],
                                    name: "index_audit_logs_on_actor_action_created_at")).to be(true)
  end
end
