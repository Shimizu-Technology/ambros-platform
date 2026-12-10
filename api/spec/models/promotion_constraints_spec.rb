require "rails_helper"

# p2.03: database-level and model guarantees for Current Guam promotions. Raw SQL is used where the
# point is that the database refuses even when the model is bypassed.
RSpec.describe "Promotion constraints" do
  let(:connection) { ActiveRecord::Base.connection }
  let(:lager) { promo_brand("spec-promo-lager", family: "spec-promo-lager-family") }
  let(:lager_zero) { promo_brand("spec-promo-lager-zero", category_slug: "non-alcoholic", family: "spec-promo-lager-family") }
  let(:light) { promo_brand("spec-promo-light") }
  let(:tea) { promo_brand("spec-promo-tea", category_slug: "non-alcoholic") }
  let(:tobacco_brand) { promo_brand("spec-promo-tobacco-co", category_slug: "tobacco") }

  def savepoint(&block)
    ActiveRecord::Base.transaction(requires_new: true, &block)
  end

  def insert_link_sql(promotion_id, brand_id)
    <<~SQL
      INSERT INTO promotion_brands (promotion_id, brand_id, position, created_at, updated_at)
      VALUES (#{Integer(promotion_id)}, #{Integer(brand_id)}, 9, now(), now())
    SQL
  end

  describe "tobacco block on promotion_brands" do
    let!(:promotion) { create_promotion!(brands: [ lager ]) }

    it "refuses a tobacco-category brand at the database even when the model is bypassed" do
      expect { savepoint { connection.execute(insert_link_sql(promotion.id, tobacco_brand.id)) } }
        .to raise_error(ActiveRecord::StatementInvalid, /promotion_brands cannot reference a tobacco brand/)
      expect(promotion.promotion_brands.reload.map(&:brand_id)).to eq([ lager.id ])
    end

    it "refuses a brand flagged tobacco corporate-only outside the tobacco category" do
      # The brands_tobacco_corporate_compliance check allows the flag on any category, so the
      # trigger's corporate-only test is what stops this one.
      flagged = promo_brand("spec-promo-flagged")
      flagged.update_columns(is_tobacco_corporate_only: true)
      expect { savepoint { connection.execute(insert_link_sql(promotion.id, flagged.id)) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot reference a tobacco brand/)
    end

    it "refuses moving an existing link onto a tobacco brand" do
      link = promotion.promotion_brands.first
      expect { savepoint { link.update_columns(brand_id: tobacco_brand.id) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot reference a tobacco brand/)
    end

    it "refuses it in the model too, with a validation error" do
      promotion.promotion_brands.build(brand: tobacco_brand, position: 1)
      expect(promotion).not_to be_valid
      expect(promotion.errors[:brand_ids].join).to include("tobacco")
    end
  end

  describe "reclassification guard" do
    before { create_promotion!(brands: [ lager, light ]) }

    it "refuses moving a promoted brand into the tobacco category at the database" do
      tobacco_category = reward_category("tobacco")
      expect do
        savepoint do
          connection.execute("UPDATE brands SET brand_category_id = #{tobacco_category.id}, is_tobacco_corporate_only = true " \
                             "WHERE id = #{light.id}")
        end
      end.to raise_error(ActiveRecord::StatementInvalid, /referenced by promotion_brands and cannot be reclassified as tobacco/)
    end

    it "refuses flagging a promoted brand tobacco corporate-only" do
      expect { savepoint { light.update_columns(is_tobacco_corporate_only: true) } }
        .to raise_error(ActiveRecord::StatementInvalid, /referenced by promotion_brands/)
    end

    it "refuses renaming a promoted brand's category to tobacco" do
      wine = promo_brand("spec-promo-wine", category_slug: "wine")
      create_promotion!(brands: [ wine ])
      expect { savepoint { wine.brand_category.update_columns(slug: "tobacco", regulated_category: true) } }
        .to raise_error(ActiveRecord::StatementInvalid, /promotion_brands and cannot become tobacco/)
    end

    it "gives the model a validation error before the database is reached" do
      light.brand_category = reward_category("tobacco")
      light.is_tobacco_corporate_only = true
      expect(light).not_to be_valid
      expect(light.errors[:brand_category_id].join).to include("Current Guam promotion")
    end

    it "still lets a brand on no promotion move to tobacco" do
      other = promo_brand("spec-promo-unlinked")
      other.update!(brand_category: reward_category("tobacco"), is_tobacco_corporate_only: true)
      expect(other.reload.brand_category.slug).to eq("tobacco")
    end
  end

  describe "NA / alcohol variant separation (Beer Institute §4.k)" do
    it "refuses a beer-branded NA line with its alcohol variant in one promotion" do
      promotion = Promotion.new(promotion_attributes)
      [ lager, lager_zero ].each_with_index { |brand, i| promotion.promotion_brands.build(brand: brand, position: i) }
      expect(promotion).not_to be_valid
      expect(promotion.errors[:brand_ids].join).to include("non-alcoholic line with its alcohol variant")
    end

    it "allows the NA line with unrelated alcohol brands, and unrelated NA brands with the alcohol variant" do
      expect(create_promotion!(brands: [ lager_zero, light ])).to be_persisted
      expect(create_promotion!(brands: [ lager, tea ])).to be_persisted
    end

    it "refuses a brand edit that would create the pair on an existing promotion" do
      create_promotion!(brands: [ lager_zero, light ])
      light.brand_family_id = "spec-promo-lager-family"
      expect(light).not_to be_valid
      expect(light.errors[:brand_family_id].join).to include("alcohol variant")
    end
  end

  describe "content rules" do
    it "needs at least one brand, official rules and the SASE/AMOE instructions" do
      promotion = Promotion.new(promotion_attributes(official_rules_markdown: " ", sase_amoe_instructions: nil))
      expect(promotion).not_to be_valid
      expect(promotion.errors.attribute_names).to include(:brand_ids, :official_rules_markdown, :sase_amoe_instructions)
    end

    it "refuses an end before the start, in the model and the database" do
      promotion = create_promotion!(brands: [ lager ])
      promotion.ends_at = promotion.starts_at - 1.hour
      expect(promotion).not_to be_valid
      expect { savepoint { promotion.update_columns(ends_at: promotion.starts_at - 1.hour) } }
        .to raise_error(ActiveRecord::StatementInvalid, /promotions_ends_after_start/)
    end

    it "refuses a hero photo that shows minors or carries alcohol imagery outside an alcohol scope" do
      minors = MediaAsset.create!(object_key: "spec/promo-minors.jpg", alt_text: "Synthetic", license_status: "licensed",
                                  usage_scope: "current_guam", shows_minors: true)
      archival = MediaAsset.create!(object_key: "spec/promo-archival.jpg", alt_text: "Synthetic", license_status: "licensed",
                                    usage_scope: "archival_corporate", depicts_alcohol_or_tobacco: true)
      [ minors, archival ].each do |asset|
        promotion = Promotion.new(promotion_attributes(hero_media: asset))
        promotion.promotion_brands.build(brand: lager, position: 0)
        expect(promotion).not_to be_valid
        expect(promotion.errors[:hero_media_id]).to be_present
      end
    end
  end
end
