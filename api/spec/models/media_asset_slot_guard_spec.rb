require "rails_helper"

# The attachment guard (slice M1): a classification edit, status change or replacement must never
# leave a photo attached where it's no longer allowed. One example per foreign key into
# media_assets (all 19), each with its own slot rule, plus the edits each slot still allows.
RSpec.describe MediaAsset, "attachment guard" do
  def clean_photo(key, **attrs)
    MediaAsset.create!({ object_key: "media/2026/spec-guard-#{key}-large.webp", alt_text: "Synthetic #{key}",
                         license_status: "licensed", usage_scope: "open_corporate" }.merge(attrs))
  end

  def guard_message(photo, attrs)
    expect(photo.update(attrs)).to be(false), "expected #{attrs} to be refused"
    photo.errors.map(&:message).join(" ")
  end

  let(:branch) { Branch.create!(slug: "spec-guard-island", name: "Synthetic Island", territory_code: "GU", timezone: "Pacific/Guam") }
  let(:juice) { reward_brand(slug: "spec-guard-juice", category_slug: "non-alcoholic", name: "Synthetic Juice") }
  let(:lager) { reward_brand(slug: "spec-guard-lager", category_slug: "beer", name: "Synthetic Lager") }

  # [foreign key, how to attach, a refused edit, the sentence it gives]
  {
    "site_settings.hero_then_media_id" => [
      ->(photo) { SiteSetting.current.update!(hero_then_media: photo) },
      { shows_minors: true }, "Homepage: then photo uses this photo, and it may show someone under 21"
    ],
    "site_settings.hero_now_media_id" => [
      ->(photo) { SiteSetting.current.update!(hero_now_media: photo) },
      { needs_supplier_clearance: true }, "Homepage: now photo uses this photo, and it's waiting on supplier approval"
    ],
    "site_settings.hero_mosaic_target_media_id" => [
      ->(photo) { SiteSetting.current.update!(hero_mosaic_target_media: photo) },
      { usage_scope: "current_guam" }, "Homepage: hero photo uses this photo, and it's marked for Current Guam, not open pages"
    ],
    "site_settings.brands_door_media_id" => [
      ->(photo) { SiteSetting.current.update!(brands_door_media: photo) },
      { needs_supplier_clearance: true }, "Homepage: brands door photo uses this photo, and it's waiting on supplier approval"
    ],
    "site_settings.team_media_id" => [
      ->(photo) { SiteSetting.current.update!(team_media: photo) },
      { shows_minors: true }, "Homepage: team photo uses this photo, and it may show someone under 21"
    ],
    "site_settings.founder_media_id" => [
      ->(photo) { SiteSetting.current.update!(founder_media: photo) },
      { usage_scope: "current_guam" }, "Homepage: founder portrait uses this photo, and it's marked for Current Guam, not open pages"
    ],
    "site_settings.founder_family_media_id" => [
      ->(photo) { SiteSetting.current.update!(founder_family_media: photo) },
      { shows_minors: true }, "Homepage: founder family photo uses this photo, and it may show someone under 21"
    ],
    "hero_mosaic_tiles.media_asset_id" => [
      ->(photo) { HeroMosaicTile.create!(media_asset: photo, sort_order: 0) },
      { needs_supplier_clearance: true }, "Homepage: mosaic tile uses this photo, and it's waiting on supplier approval"
    ],
    "leadership_profiles.photo_media_id" => [
      ->(photo) { LeadershipProfile.create!(slug: "spec-guard-leader", name: "Synthetic Leader", title: "Synthetic Title", photo_media: photo) },
      { shows_minors: true }, "Leadership: Synthetic Leader (portrait) uses this photo, and it may show someone under 21"
    ],
    "history_milestones.media_id" => [
      lambda { |photo|
        HistoryMilestone.create!(era_slug: "spec-1950", year_label: "1950", stop_location: "Synthetic", title: "Synthetic Stop",
                                 body: "Synthetic.", sort_order: 1, media: photo)
      },
      { usage_scope: "gated_alcohol" }, "History: Synthetic Stop (main photo) uses this photo, and it's marked for alcohol brand photos"
    ],
    "history_milestones.photo_media_id" => [
      lambda { |photo|
        HistoryMilestone.create!(era_slug: "spec-1951", year_label: "1951", stop_location: "Synthetic", title: "Synthetic Photo Stop",
                                 body: "Synthetic.", sort_order: 2, photo_media: photo)
      },
      { needs_supplier_clearance: true }, "History: Synthetic Photo Stop (small photo) uses this photo, and it's waiting on supplier approval"
    ],
    "community_initiatives.media_id" => [
      ->(photo) { CommunityInitiative.create!(slug: "spec-guard-cleanup", title: "Synthetic Cleanup", body: "Synthetic.", sort_order: 1, media: photo) },
      { shows_minors: true }, "Community: Synthetic Cleanup (photo) uses this photo, and it may show someone under 21"
    ],
    "curated_events.media_id (open event)" => [
      ->(photo) { CuratedEvent.create!(slug: "spec-guard-fair", title: "Synthetic Fair", starts_at: 3.days.from_now, summary: "Synthetic.", media: photo) },
      { usage_scope: "current_guam" }, "Event: Synthetic Fair (photo) uses this photo, and it's marked for Current Guam, not open pages"
    ],
    "curated_events.media_id (21+ event)" => [
      lambda { |photo|
        CuratedEvent.create!(slug: "spec-guard-tasting", title: "Synthetic Tasting", starts_at: 3.days.from_now, summary: "Synthetic.",
                             age_gate_21: true, media: photo)
      },
      { shows_minors: true }, "Event: Synthetic Tasting (photo) uses this photo, and it may show someone under 21"
    ],
    "branches.hero_media_id" => [
      ->(photo) { branch.update!(hero_media: photo) },
      { shows_minors: true }, "Island: Synthetic Island (main photo) uses this photo, and it may show someone under 21"
    ],
    "branches.crest_media_id" => [
      ->(photo) { branch.update!(crest_media: photo) },
      { needs_supplier_clearance: true }, "Island: Synthetic Island (crest) uses this photo, and it's waiting on supplier approval"
    ],
    "brands.logo_media_asset_id" => [
      ->(photo) { juice.update!(logo_media_asset: photo) },
      { shows_minors: true }, "Brand: Synthetic Juice (logo) uses this photo, and it may show someone under 21"
    ],
    "brands.hero_media_asset_id" => [
      ->(photo) { juice.update!(hero_media_asset: photo) },
      { usage_scope: "gated_alcohol" }, "Brand: Synthetic Juice (main photo) uses this photo, and it's marked for alcohol brand photos, not this brand"
    ],
    "promotions.hero_media_id" => [
      ->(photo) { create_promotion!(brands: [ lager ], hero_media: photo) },
      { shows_minors: true }, "Promotion: Spec Watch Party (main photo) uses this photo, and it may show someone under 21"
    ],
    "reward_items.media_id" => [
      ->(photo) { shop_item!(slug: "spec-guard-hat", media: photo) },
      { usage_scope: "archival_corporate", depicts_alcohol_or_tobacco: true },
      "Rewards item: Spec Guard Hat (photo) uses this photo, and it shows alcohol or tobacco without being marked as alcohol brand or Current Guam creative"
    ]
  }.each do |foreign_key, (attach, refused_edit, sentence)|
    it "guards #{foreign_key}" do
      photo = clean_photo(foreign_key.parameterize)
      instance_exec(photo, &attach)

      expect(guard_message(photo, refused_edit)).to include(sentence)
      expect(photo.reload.attributes.slice(*refused_edit.keys.map(&:to_s)).values).not_to eq(refused_edit.values)

      # Edits that don't break the slot still save.
      expect(photo.update(alt_text: "Synthetic edited description", focal_point: "40% 60%")).to be(true)
    end
  end

  it "covers all 19 foreign keys into media_assets" do
    fk_columns = ActiveRecord::Base.connection.select_rows(<<~SQL.squish).map { |table, column| "#{table}.#{column}" }
      SELECT c.conrelid::regclass::text, a.attname FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
      WHERE c.contype = 'f' AND c.confrelid = 'media_assets'::regclass AND c.conrelid <> 'media_uploads'::regclass
    SQL
    covered = MediaSlots::ATTACHMENTS.map { |a| "#{a.model.constantize.table_name}.#{a.column}" }
    expect(covered).to match_array(fk_columns)
    expect(covered.size).to eq(19)
  end

  # MediaSlots words the rules for people; the models keep their own checks. Both must agree on
  # every combination of answers, or a picker could offer a photo the save then refuses.
  it "agrees with the model rules on every combination of answers" do
    scopes = MediaAsset::USAGE_SCOPES
    combos = scopes.product([ true, false ], [ true, false ], [ true, false ])
    combos.each do |scope, alcohol, supplier, minors|
      photo = MediaAsset.new(object_key: "x", alt_text: "x", license_status: "licensed", usage_scope: scope,
                             depicts_alcohol_or_tobacco: alcohol, needs_supplier_clearance: supplier, shows_minors: minors)
      label = [ scope, alcohol, supplier, minors ].inspect
      expect(MediaSlots.eligible?(photo, "homepage")).to eq(photo.open_page_refusal_reasons.empty?), label
      expect(MediaSlots.eligible?(photo, "community")).to eq(photo.open_corporate_refusal_reasons.empty?), label
      expect(MediaSlots.eligible?(photo, "promotion_hero")).to eq(Promotion.new.hero_refusal_reasons(photo).empty?), label
      [ juice, lager ].each do |brand|
        expect(MediaSlots.eligible?(photo, "brand", brand: brand)).to eq(photo.brand_page_refusal_reasons(brand).empty?), "#{label} #{brand.slug}"
      end
    end
  end

  # Every model's real attach validation (MediaSlotAttachment) and the picker's SQL scope must
  # accept exactly what MediaSlots.eligible? accepts, for every slot and every combination of
  # answers, so a picker never offers a photo the save then refuses (or the reverse).
  it "matches the model attach validations and the picker SQL to MediaSlots for every slot" do
    attach = {
      "homepage" => [ ->(a) { SiteSetting.current.tap { |s| s.hero_then_media = a } }, :hero_then_media ],
      "homepage (team)" => [ ->(a) { SiteSetting.current.tap { |s| s.team_media = a } }, :team_media ],
      "homepage (mosaic)" => [ ->(a) { HeroMosaicTile.new(media_asset: a, sort_order: 0) }, :media_asset ],
      "founder" => [ ->(a) { SiteSetting.current.tap { |s| s.founder_family_media = a } }, :founder_family_media ],
      "leadership" => [ ->(a) { LeadershipProfile.new(slug: "spec-agree", name: "Synthetic", title: "Title", photo_media: a) }, :photo_media ],
      "history" => [ ->(a) { HistoryMilestone.new(era_slug: "spec-agree", year_label: "1950", stop_location: "X", title: "X", body: "X", media: a) }, :media ],
      "history_photo" => [ lambda { |a|
        HistoryMilestone.new(era_slug: "spec-agree", year_label: "1950", stop_location: "X", title: "X", body: "X", photo_media: a)
      }, :photo_media ],
      "community" => [ ->(a) { CommunityInitiative.new(slug: "spec-agree", title: "X", body: "X", sort_order: 1, media: a) }, :media ],
      "event" => [ ->(a) { CuratedEvent.new(slug: "spec-agree", title: "X", starts_at: 2.days.from_now, summary: "X", media: a) }, :media ],
      "event_21" => [ lambda { |a|
        CuratedEvent.new(slug: "spec-agree", title: "X", starts_at: 2.days.from_now, summary: "X", age_gate_21: true, media: a)
      }, :media ],
      "island_hero" => [ ->(a) { Branch.new(slug: "spec-agree", name: "X", territory_code: "GU", timezone: "Pacific/Guam", hero_media: a) }, :hero_media ],
      "island_crest" => [ ->(a) { Branch.new(slug: "spec-agree", name: "X", territory_code: "GU", timezone: "Pacific/Guam", crest_media: a) }, :crest_media ],
      "brand (juice)" => [ ->(a) { Brand.new(brand_category: juice.brand_category, slug: "spec-agree-j", name: "X", logo_media_asset: a) }, :logo_media_asset ],
      "brand (lager)" => [ ->(a) { Brand.new(brand_category: lager.brand_category, slug: "spec-agree-l", name: "X", hero_media_asset: a) }, :hero_media_asset ],
      "promotion_hero" => [ ->(a) { Promotion.new(promotion_attributes(hero_media: a)) }, :hero_media_id ],
      "reward_item" => [ lambda { |a|
        RewardItem.new(slug: "spec-agree", title: "X", short_name: "X", kind: "merch", category: "hats", points_cost: 1, stock_qty: 1, media: a)
      }, :media_id ]
    }
    photos = MediaAsset::USAGE_SCOPES.product([ true, false ], [ true, false ], [ true, false ]).filter_map do |scope, alcohol, supplier, minors|
      next if scope == "open_corporate" && alcohol # the database refuses this combination

      clean_photo("agree-#{scope}-#{alcohol}-#{supplier}-#{minors}", usage_scope: scope, depicts_alcohol_or_tobacco: alcohol,
                                                                      needs_supplier_clearance: supplier, shows_minors: minors)
    end
    photos << clean_photo("agree-processing", status: "processing")

    attach.each do |label, (build, attribute)|
      slot = label.split(" ").first
      brand = { "brand (juice)" => juice, "brand (lager)" => lager }[label]
      eligible_sql = MediaSlots.eligible_scope(slot, brand: brand).where(id: photos.map(&:id)).pluck(:id).to_set
      photos.each do |photo|
        record = build.call(photo)
        record.valid?
        expected = MediaSlots.eligible?(photo, slot, brand: brand)
        expect(record.errors[attribute].empty?).to eq(expected), "#{label} model vs MediaSlots for #{photo.object_key}: #{record.errors[attribute]}"
        expect(eligible_sql.include?(photo.id)).to eq(expected), "#{label} SQL vs MediaSlots for #{photo.object_key}"
      end
    end
  end

  describe "production reasons for rights and supplier approval" do
    before { allow(PlatformMode).to receive(:current).and_return("production") }

    it "refuses a rights downgrade even when the photo was already waiting on a supplier" do
      photo = clean_photo("prod-supplier-first")
      SiteSetting.current.update_columns(team_media_id: photo.id)
      photo.update_columns(needs_supplier_clearance: true)

      expect(photo.update(license_status: "needs_rights")).to be(false)
      expect(photo.errors[:license_status].join).to include("its rights aren't cleared for the live site yet")
    end

    it "refuses a supplier flag even when the photo's rights were already uncleared" do
      photo = clean_photo("prod-rights-first")
      branch.update_columns(hero_media_id: photo.id)
      photo.update_columns(license_status: "needs_rights")

      expect(photo.update(needs_supplier_clearance: true)).to be(false)
      expect(photo.errors[:needs_supplier_clearance].join).to include("it's waiting on supplier approval")
    end
  end

  describe "what each slot still allows" do
    it "lets an open-corporate slot keep a photo waiting on supplier approval, but not an open-page one" do
      hero = clean_photo("hero-supplier")
      branch.update!(hero_media: hero)
      expect(hero.update(needs_supplier_clearance: true)).to be(true)

      crest = clean_photo("crest-supplier")
      branch.update!(crest_media: crest)
      expect(crest.update(needs_supplier_clearance: true)).to be(false)
    end

    it "lets a 21+ event, a promotion and an alcohol brand carry alcohol imagery marked as such" do
      event_photo = clean_photo("tasting")
      CuratedEvent.create!(slug: "spec-guard-tasting-ok", title: "Synthetic Tasting", starts_at: 3.days.from_now, summary: "Synthetic.",
                           age_gate_21: true, media: event_photo)
      expect(event_photo.update(usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)).to be(true)

      promo_photo = clean_photo("promo")
      create_promotion!(brands: [ lager ], hero_media: promo_photo)
      expect(promo_photo.update(usage_scope: "current_guam", depicts_alcohol_or_tobacco: true)).to be(true)

      lager_photo = clean_photo("lager")
      lager.update!(hero_media_asset: lager_photo)
      expect(lager_photo.update(usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)).to be(true)
    end

    it "refuses archiving or un-readying a photo while anything uses it" do
      photo = clean_photo("archive")
      SiteSetting.current.update!(team_media: photo)
      expect(guard_message(photo, status: "archived")).to include("Homepage: team photo uses this photo, and it's archived")
      expect(guard_message(photo, status: "processing")).to include("it's still processing")
    end

    it "refuses a rights downgrade in production, naming every place it's used" do
      photo = clean_photo("rights")
      SiteSetting.current.update!(team_media: photo)
      branch.update!(hero_media: photo)
      allow(PlatformMode).to receive(:current).and_return("production")

      expect(photo.update(license_status: "needs_rights")).to be(false)
      expect(photo.errors[:license_status]).to contain_exactly(
        a_string_including("Homepage: team photo uses this photo, and its rights aren't cleared for the live site yet"),
        a_string_including("Island: Synthetic Island (main photo) uses this photo, and its rights aren't cleared")
      )
    end

    it "only refuses problems the edit introduces, so a photo flagged behind the model can still be fixed" do
      photo = clean_photo("legacy")
      SiteSetting.current.update!(team_media: photo)
      photo.update_columns(shows_minors: true)

      expect(photo.update(alt_text: "Synthetic better description")).to be(true)
      expect(photo.update(shows_minors: false)).to be(true)
    end

    it "files each error under the field that caused it, worded as a whole sentence" do
      photo = clean_photo("fields")
      SiteSetting.current.update!(team_media: photo)
      photo.update(shows_minors: true, needs_supplier_clearance: true)
      expect(photo.errors.attribute_names).to contain_exactly(:shows_minors, :needs_supplier_clearance)
      expect(photo.errors.map { |e| e.options[:plain] }.uniq).to eq([ true ])
    end
  end
end
