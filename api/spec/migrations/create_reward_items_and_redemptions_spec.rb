require "rails_helper"
require Rails.root.join("db/migrate/20261211030000_create_reward_items_and_redemptions")

# A pickup store saved by the old loader with a name over the new 120-character limit must not
# abort the migration; the limit still applies to every new write. DDL is transactional in
# PostgreSQL, so the example's transaction restores the schema afterwards.
RSpec.describe CreateRewardItemsAndRedemptions do
  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  def connection
    ActiveRecord::Base.connection
  end

  after { PickupStore.reset_column_information }

  it "keeps a legacy store with a 121-character name, and refuses that length on new writes" do
    # The category links (20261211170000) point at reward_items; drop them first, as rolling back
    # in order would. The example's transaction puts them back.
    connection.execute("DROP TABLE reward_item_categories")
    # So do the drawing winners (20261211280000) and the prize pickup link to them (20261211280100).
    connection.execute("ALTER TABLE reward_redemptions DROP COLUMN reward_drawing_winner_id")
    connection.execute("DROP TABLE reward_drawing_winners")
    migrate(:down)
    long = "L" * 121
    connection.execute(<<~SQL)
      INSERT INTO pickup_stores (slug, name, village, active, created_at, updated_at)
      VALUES ('legacy-long-name', '#{long}', 'Tamuning', TRUE, now(), now())
    SQL

    expect { migrate(:up) }.not_to raise_error
    expect(connection.select_value("SELECT name FROM pickup_stores WHERE slug = 'legacy-long-name'")).to eq(long)
    expect do
      connection.transaction(requires_new: true) do
        connection.execute("UPDATE pickup_stores SET name = '#{long}' || 'x' WHERE slug = 'legacy-long-name'")
      end
    end.to raise_error(ActiveRecord::StatementInvalid, /pickup_stores_name_length/)
  end
end
