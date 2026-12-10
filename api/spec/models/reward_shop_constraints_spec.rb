require "rails_helper"

# p2.06: database-level guarantees for the Rewards shop. Raw SQL is used where the point is that
# the database refuses even when the model is bypassed.
RSpec.describe "Rewards shop database constraints" do
  let(:connection) { ActiveRecord::Base.connection }
  let(:brand) { reward_brand(slug: "spec-shop-lager") }
  let(:tobacco_brand) { reward_brand(slug: "spec-shop-tobacco-co", category_slug: "tobacco") }

  def savepoint(&block)
    ActiveRecord::Base.transaction(requires_new: true, &block)
  end

  def insert_item_sql(brand_id, slug: "spec-raw-item", stock: 1)
    <<~SQL
      INSERT INTO reward_items (slug, title, short_name, kind, category, brand_id, points_cost, stock_qty, created_at, updated_at)
      VALUES ('#{slug}', 'Raw', 'raw', 'merch', 'hats', #{brand_id.nil? ? 'NULL' : Integer(brand_id)}, 10, #{Integer(stock)}, now(), now())
    SQL
  end

  describe "tobacco block on reward_items" do
    it "refuses a tobacco-category brand at the database even when the model is bypassed" do
      expect { savepoint { connection.execute(insert_item_sql(tobacco_brand.id)) } }
        .to raise_error(ActiveRecord::StatementInvalid, /reward_items cannot reference a tobacco brand/)
    end

    it "refuses a corporate-only tobacco listing even in a non-tobacco category" do
      odd = reward_brand(slug: "spec-shop-odd")
      odd.update_columns(is_tobacco_corporate_only: true)
      expect { savepoint { connection.execute(insert_item_sql(odd.id)) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot reference a tobacco brand/)
    end

    it "refuses moving an existing item onto a tobacco brand" do
      item = shop_item!(brand: brand)
      expect { savepoint { item.update_columns(brand_id: tobacco_brand.id) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot reference a tobacco brand/)
    end

    it "lets an item with no brand through" do
      expect { connection.execute(insert_item_sql(nil, slug: "spec-raw-no-brand")) }.not_to raise_error
    end

    it "refuses it in the model too, with a validation error" do
      item = RewardItem.new(slug: "spec-tobacco-item", title: "x", short_name: "x", kind: "merch", category: "hats",
                            points_cost: 10, stock_qty: 1, brand: tobacco_brand)
      expect(item).not_to be_valid
      expect(item.errors[:brand_id].join).to include("tobacco")
    end
  end

  describe "tobacco reclassification guard" do
    let!(:item) { shop_item!(brand: brand) }

    it "refuses moving a brand on a reward item into the tobacco category at the database" do
      tobacco_category = reward_category("tobacco")
      expect { savepoint { brand.update_columns(brand_category_id: tobacco_category.id, is_tobacco_corporate_only: true) } }
        .to raise_error(ActiveRecord::StatementInvalid, /referenced by reward_items and cannot be reclassified as tobacco/)
    end

    it "refuses flagging a reward-item brand as tobacco corporate-only at the database" do
      expect { savepoint { brand.update_columns(is_tobacco_corporate_only: true) } }
        .to raise_error(ActiveRecord::StatementInvalid, /referenced by reward_items/)
    end

    it "refuses renaming a category holding reward-item brands to tobacco" do
      category = brand.brand_category
      expect { savepoint { connection.execute("UPDATE brand_categories SET slug = 'tobacco' WHERE id = #{Integer(category.id)}") } }
        .to raise_error(ActiveRecord::StatementInvalid, /holds brands referenced by reward_items/)
    end

    it "refuses it in the model with a validation error" do
      brand.reload.brand_category = reward_category("tobacco")
      expect(brand).not_to be_valid
      expect(brand.errors[:brand_category_id].join).to include("Rewards shop item")
    end
  end

  describe "stock" do
    it "refuses stock_qty below zero at the database (CHECK stock_qty >= 0)" do
      item = shop_item!(stock: 0)
      expect { savepoint { item.update_columns(stock_qty: -1) } }
        .to raise_error(ActiveRecord::StatementInvalid, /reward_items_stock_qty_non_negative/)
      expect { savepoint { connection.execute(insert_item_sql(nil, slug: "spec-negative", stock: -1)) } }
        .to raise_error(ActiveRecord::StatementInvalid, /reward_items_stock_qty_non_negative/)
    end
  end

  describe "image path" do
    it "can't climb out of the Current Guam media prefix, in the model and the database" do
      item = shop_item!(slug: "spec-path-item")
      %w[merch/../secret.webp ../x.webp merch/./x.webp merch//x.webp].each do |bad|
        expect(item.update(image_path: bad)).to be(false), bad
      end
      expect { savepoint { item.update_columns(image_path: "merch/../secret.webp") } }
        .to raise_error(ActiveRecord::StatementInvalid, /reward_items_image_path_format/)
      expect(item.update(image_path: "merch/spec-hat.v2.webp")).to be(true)
    end
  end

  describe "official rules link" do
    let!(:raffle) { shop_item!(slug: "spec-rules-raffle", kind: "raffle", draw_at: 10.days.from_now) }

    it "refuses a port a browser can't open, and a stored one never opens production entries" do
      expect(raffle.update(official_rules_url: "https://example.test:65536/rules")).to be(false)
      raffle.reload.update!(sase_amoe_instructions: "Mail a 3 x 5 card.")
      raffle.update_columns(official_rules_url: "https://example.test:65536/rules")
      expect(raffle.reload.raffle_entries_open?(mode: "production")).to be(false)
      raffle.update!(official_rules_url: "https://example.test:8443/rules")
      expect(raffle.raffle_entries_open?(mode: "production")).to be(true)
    end

    it "needs an https link with a real host, in the model and the database" do
      %w[https://? https:// http://example.test/rules].each do |bad|
        expect(raffle.update(official_rules_url: bad)).to be(false), bad
      end
      expect { savepoint { raffle.update_columns(official_rules_url: "https://?") } }
        .to raise_error(ActiveRecord::StatementInvalid, /reward_items_official_rules_url_https/)
      expect(raffle.update(official_rules_url: "https://example.test/rules?v=1")).to be(true)
    end
  end

  describe "raffle items" do
    it "always carry the demo Official Rules / AMOE notice, and merch never does" do
      raffle = shop_item!(slug: "spec-raffle", kind: "raffle", draw_at: 10.days.from_now)
      merch = shop_item!(slug: "spec-merch")
      expect(raffle.raffle_notice).to eq("Demo — Official Rules / AMOE required before live launch")
      expect(merch.raffle_notice).to be_nil
    end

    it "keeps kind and category in step (a raffle is always in Raffles)" do
      expect { savepoint { connection.execute(<<~SQL) } }.to raise_error(ActiveRecord::StatementInvalid, /raffle_category_matches_kind/)
        INSERT INTO reward_items (slug, title, short_name, kind, category, points_cost, stock_qty, created_at, updated_at)
        VALUES ('spec-bad-raffle', 'Raw', 'raw', 'raffle', 'hats', 10, 1, now(), now())
      SQL
    end
  end

  describe "reward_redemptions" do
    let!(:store) { shop_store! }
    let!(:member) { create_active_member!(demo_phone(41)) }
    let!(:item) { shop_item! }

    it "refuses a pickup with no expires_at (a NULL would slip past the equality)" do
      sql = insert_redemption_sql(expires_offset: "7 days").sub(
        "'2027-01-04 02:00:00'::timestamp + interval '7 days'", "NULL"
      )
      expect { savepoint { connection.execute(sql) } }
        .to raise_error(ActiveRecord::StatementInvalid, /reward_redemptions_pickup_shape/)
    end

    # Slice R6: validated (no longer NOT VALID), so it holds for every row, old ones included.
    it "refuses a handed-over pickup with no ID check recorded, and the check is validated" do
      connection.execute(insert_redemption_sql(expires_offset: "7 days"))
      id = connection.select_value("SELECT id FROM reward_redemptions WHERE confirmation_code = 'CG-RAW234'")
      expect { savepoint { connection.execute("UPDATE reward_redemptions SET status = 'fulfilled' WHERE id = #{Integer(id)}") } }
        .to raise_error(ActiveRecord::StatementInvalid, /reward_redemptions_fulfilled_id_checked/)
      connection.execute("UPDATE reward_redemptions SET status = 'fulfilled', id_checked_at = now() WHERE id = #{Integer(id)}")

      validated = connection.select_value(
        "SELECT convalidated FROM pg_constraint WHERE conname = 'reward_redemptions_fulfilled_id_checked'"
      )
      expect(validated).to be(true)
    end

    def insert_redemption_sql(expires_offset:)
      <<~SQL
        INSERT INTO reward_redemptions (confirmation_code, consumer_account_id, reward_item_id, kind, points_spent,
          pickup_store_id, pickup_date, pickup_window, pickup_window_ends_at, expires_at, status, created_at, updated_at)
        VALUES ('CG-RAW234', #{Integer(member.id)}, #{Integer(item.id)}, 'pickup', 10, #{Integer(store.id)},
          '2027-01-04', 'am', '2027-01-04 02:00:00', '2027-01-04 02:00:00'::timestamp + interval '#{expires_offset}',
          'pending_pickup', now(), now())
      SQL
    end

    it "requires expires_at to be exactly the pickup window end + 7 days" do
      expect { savepoint { connection.execute(insert_redemption_sql(expires_offset: "6 days")) } }
        .to raise_error(ActiveRecord::StatementInvalid, /reward_redemptions_pickup_shape/)
      expect { connection.execute(insert_redemption_sql(expires_offset: "7 days")) }.not_to raise_error
    end
  end
end
