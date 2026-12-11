require "rails_helper"
require "tmpdir"

RSpec.describe CmsSeedBundleLoader do
  let(:memory_storage) { CmsBundleStorage::MemoryAdapter.new }

  let(:valid_bundle) do
    {
      "media_assets" => [
        {
          "object_key" => "seed/open/hero-then.jpg",
          "public_url" => "https://media.shimizu-technology.com/seed/open/hero-then.jpg",
          "alt_text" => "Synthetic archival warehouse photo",
          "license_status" => "ambros_official",
          "usage_scope" => "archival_corporate",
          "depicts_alcohol_or_tobacco" => false,
          "needs_supplier_clearance" => false
        },
        {
          "object_key" => "seed/open/hero-now.jpg",
          "public_url" => "https://media.shimizu-technology.com/seed/open/hero-now.jpg",
          "alt_text" => "Synthetic modern headquarters photo",
          "license_status" => "licensed",
          "usage_scope" => "open_corporate",
          "depicts_alcohol_or_tobacco" => false,
          "needs_supplier_clearance" => false
        },
        {
          "object_key" => "seed/gated/beer-logo.svg",
          "public_url" => "https://media.shimizu-technology.com/seed/gated/beer-logo.svg",
          "alt_text" => "Synthetic lager brand mark",
          "license_status" => "licensed",
          "usage_scope" => "gated_alcohol",
          "depicts_alcohol_or_tobacco" => true,
          "needs_supplier_clearance" => false
        }
      ],
      "branches" => [
        {
          "slug" => "guam-hq",
          "name" => "Ambros Guam HQ",
          "territory_code" => "GU",
          "timezone" => "Pacific/Guam",
          "address" => "Synthetic Harmon Park, Guam",
          "phone" => "+1 (671) 000-1949",
          "contact_email" => "guam-desk@example.test",
          "hours_json" => {
            "warehouse" => [ { "days" => "Mon-Fri", "hours" => "8:00 AM - 4:30 PM" } ],
            "office" => [ { "days" => "Mon-Fri", "hours" => "8:00 AM - 5:00 PM" } ]
          },
          "hero_media_object_key" => "seed/open/hero-now.jpg",
          "description" => "Synthetic Guam HQ branch.",
          "sort_order" => 1,
          "active" => true
        }
      ],
      "service_markets" => [
        {
          "slug" => "fsm-yap",
          "name" => "Yap",
          "region_group" => "fsm",
          "serving_branch_slug" => "guam-hq",
          "description" => "Synthetic Yap export market.",
          "sort_order" => 1,
          "active" => true
        }
      ],
      "pickup_stores" => [
        {
          "slug" => "guam-tamuning-central",
          "name" => "Tamuning Pickup Point",
          "village" => "Tamuning",
          "active" => true
        }
      ],
      "brand_categories" => [
        {
          "slug" => "beer",
          "name" => "Beer & Malt Beverages",
          "description" => "Regulated 21+ malt beverages.",
          "regulated_category" => true,
          "sort_order" => 10,
          "active" => true
        },
        {
          "slug" => "tobacco",
          "name" => "Tobacco (Corporate 21+)",
          "description" => "Corporate text-only listings.",
          "regulated_category" => true,
          "sort_order" => 60,
          "active" => true
        },
        {
          "slug" => "non-alcoholic",
          "name" => "Non-Alcoholic Beverages",
          "description" => "Refreshment beverages.",
          "regulated_category" => false,
          "sort_order" => 40,
          "active" => true
        }
      ],
      "brands" => [
        {
          "slug" => "seed-island-lager",
          "brand_category_slug" => "beer",
          "name" => "Seed Island Lager",
          "supplier_name" => "Seed Breweries",
          "summary" => "Synthetic beer brand loaded from private bundle.",
          "age_gate_21" => true,
          "is_tobacco_corporate_only" => false,
          "logo_media_object_key" => "seed/gated/beer-logo.svg",
          "territory_slugs" => [ "guam-hq" ],
          "service_market_slugs" => [ "fsm-yap" ],
          "featured" => true,
          "sort_order" => 10,
          "is_sample" => false,
          "active" => true
        },
        {
          "slug" => "seed-tobacco-corp",
          "brand_category_slug" => "tobacco",
          "name" => "Seed Tobacco Corp",
          "supplier_name" => "Seed Tobacco Corp",
          "age_gate_21" => true,
          "is_tobacco_corporate_only" => true,
          "territory_slugs" => [ "guam-hq" ],
          "sort_order" => 60,
          "is_sample" => false,
          "active" => true
        }
      ],
      "history_milestones" => [
        {
          "era_slug" => "seed-1949",
          "year_label" => "1949",
          "stop_location" => "East Hagatna",
          "title" => "Seed Founding Stop",
          "body" => "Synthetic milestone body loaded from bundle.",
          "media_object_key" => "seed/open/hero-then.jpg",
          "sort_order" => 10,
          "active" => true
        }
      ],
      "community_initiatives" => [
        {
          "slug" => "seed-recycling",
          "title" => "Seed Recycling Program",
          "metric_highlight" => "500+ Sample Units",
          "body" => "Synthetic community impact item.",
          "media_object_key" => "seed/open/hero-now.jpg",
          "sort_order" => 10,
          "active" => true
        }
      ],
      "curated_events" => [
        {
          "slug" => "seed-open-event",
          "title" => "Seed Community Gathering",
          "site_scope" => "ambros",
          "timezone" => "Pacific/Guam",
          "starts_at" => "2027-07-18T08:00:00Z",
          "ends_at" => "2027-07-18T12:00:00Z",
          "venue" => "Synthetic Civic Plaza",
          "summary" => "Synthetic open community gathering.",
          "source_kind" => "curated",
          "age_gate_21" => false,
          "branch_slug" => "guam-hq",
          "media_object_key" => "seed/open/hero-now.jpg",
          "is_sample" => false,
          "active" => true
        }
      ],
      "application_form_templates" => [
        {
          "slug" => "seed-standard-app",
          "name" => "Seed Standard Application",
          "description" => "Standard global template.",
          "fields_json" => [
            {
              "key" => "work_authorized",
              "label" => "Are you legally authorized to work in this territory?",
              "field_type" => "yes_no",
              "required" => true,
              "section" => "Eligibility"
            }
          ],
          "active" => true
        }
      ],
      "job_postings" => [
        {
          "slug" => "seed-warehouse-driver",
          "branch_slug" => "guam-hq",
          "application_form_template_slug" => "seed-standard-app",
          "title" => "Seed Warehouse Driver",
          "department" => "Operations",
          "employment_type" => "full_time",
          "location_label" => "Harmon, Guam",
          "summary" => "Deliver wholesale orders across Guam.",
          "status" => "open",
          "sort_order" => 10,
          "is_sample" => false
        }
      ],
      "announcements" => [
        {
          "title" => "Seed Holiday Hours",
          "body" => "Warehouse closes at noon on Friday.",
          "cta_label" => "Guam Hub",
          "cta_url" => "/oceania/guam-hq",
          "branch_slug" => "guam-hq",
          "timezone" => "Pacific/Guam",
          "starts_at" => "2026-12-01T00:00:00Z",
          "ends_at" => "2027-12-31T23:59:59Z",
          "active" => true
        }
      ],
      "site_settings" => {
        "age_gate_copy_version" => 2,
        "hero_headline" => "500 cases in 1949. Seed Bundle Ready.",
        "hero_then_media_object_key" => "seed/open/hero-then.jpg",
        "hero_now_media_object_key" => "seed/open/hero-now.jpg",
        "footer_greeting" => "Håfa Adai!"
      }
    }
  end

  it "moves a question from a job to its form in one bundle (the job drops it before the form is checked)" do
    CmsBundleStorage.adapter = memory_storage
    first = valid_bundle.deep_dup
    first["job_postings"][0]["custom_fields_json"] = [
      { "key" => "shift", "label" => "Which shift?", "field_type" => "text", "required" => false }
    ]
    CmsBundleStorage.put_json(key: "seed-bundles/move-v1.json", payload: first)
    described_class.load!(s3_key: "seed-bundles/move-v1.json")
    expect(JobPosting.find_by!(slug: "seed-warehouse-driver").custom_fields_json.map { |f| f["key"] }).to eq([ "shift" ])

    moved = valid_bundle.deep_dup
    moved["application_form_templates"][0]["fields_json"] << {
      "key" => "shift", "label" => "Which shift?", "field_type" => "text", "required" => false
    }
    CmsBundleStorage.put_json(key: "seed-bundles/move-v2.json", payload: moved)
    expect { described_class.load!(s3_key: "seed-bundles/move-v2.json") }.not_to raise_error

    expect(JobPosting.find_by!(slug: "seed-warehouse-driver").custom_fields_json).to eq([])
    expect(ApplicationFormTemplate.find_by!(slug: "seed-standard-app").fields_json.map { |f| f["key"] })
      .to eq(%w[work_authorized shift])
  end

  it "idempotently upserts all supported CMS tables from private S3 storage and writes a non-PII audit log" do
    CmsBundleStorage.adapter = memory_storage
    CmsBundleStorage.put_json(key: "seed-bundles/test-v1.json", payload: valid_bundle)

    first_result = described_class.load!(s3_key: "seed-bundles/test-v1.json")
    expect(first_result[:source]).to eq("s3:seed-bundles/test-v1.json")
    expect(first_result[:counts]).to include(
      "media_assets" => 3,
      "branches" => 1,
      "service_markets" => 1,
      "pickup_stores" => 1,
      "brand_categories" => 3,
      "brands" => 2,
      "history_milestones" => 1,
      "community_initiatives" => 1,
      "curated_events" => 1,
      "application_form_templates" => 1,
      "job_postings" => 1,
      "announcements" => 1,
      "site_settings" => 1
    )

    expect(SiteSetting.current.age_gate_copy_version).to eq(2)
    expect(SiteSetting.current.hero_then_media.object_key).to eq("seed/open/hero-then.jpg")
    expect(Brand.find_by!(slug: "seed-island-lager").service_market_ids).to eq([ ServiceMarket.find_by!(slug: "fsm-yap").id ])

    # Second run is strictly idempotent (zero duplicate rows)
    updated_bundle = valid_bundle.deep_dup
    updated_bundle["branches"][0]["name"] = "Ambros Guam HQ Updated"
    CmsBundleStorage.put_json(key: "seed-bundles/test-v1.json", payload: updated_bundle)

    described_class.load!(s3_key: "seed-bundles/test-v1.json")
    expect(Branch.where(slug: "guam-hq").count).to eq(1)
    expect(Branch.find_by!(slug: "guam-hq").name).to eq("Ambros Guam HQ Updated")
    expect(Brand.where(slug: "seed-island-lager").count).to eq(1)
    expect(Announcement.where(title: "Seed Holiday Hours").count).to eq(1)

    audit = AuditLog.where(action: "cms.seed_bundle_loaded").order(:id).last
    expect(audit).to be_present
    expect(audit.target_type).to eq("CmsSeedBundle")
    expect(audit.metadata_json["counts"]["brands"]).to eq(2)
  end

  it "loads from an explicit local file path via CMS_SEED_BUNDLE_PATH" do
    Dir.mktmpdir do |dir|
      path = File.join(dir, "bundle.json")
      File.write(path, JSON.pretty_generate(valid_bundle))

      result = described_class.load!(env: { "CMS_SEED_BUNDLE_PATH" => path })
      expect(result[:source]).to eq("file:bundle.json")
      expect(Brand.find_by!(slug: "seed-island-lager")).to be_present
    end
  end

  it "keeps the data-only age_gate_21 flag true on regulated categories even when a bundle says false" do
    bundle = valid_bundle.deep_dup
    bundle["brands"][0]["age_gate_21"] = false

    described_class.load!(bundle_data: bundle)

    expect(Brand.find_by!(slug: "seed-island-lager").age_gate_21).to be(true)
  end

  it "preserves existing safety flags on partial re-runs (gated NA brand age_gate_21 and MediaAsset clearance/alcohol flags)" do
    # The brands below serve guam-hq, which a structure-only test database doesn't have.
    Branch.find_or_create_by!(slug: "guam-hq") do |branch|
      branch.name = "Ambros Guam HQ"
      branch.territory_code = "GU"
      branch.timezone = "Pacific/Guam"
    end
    na_cat = BrandCategory.find_or_create_by!(slug: "non-alcoholic") do |c|
      c.name = "Non-Alcoholic Beverages"
      c.regulated_category = false
    end

    gated_na = Brand.create!(
      brand_category: na_cat,
      slug: "synthetic-zero-malt",
      name: "Synthetic Zero Malt",
      supplier_name: "Seed Breweries",
      summary: "Non-alcoholic malt extension gated 21+.",
      age_gate_21: true,
      territory_slugs: [ "guam-hq" ]
    )

    clearance_asset = MediaAsset.create!(
      object_key: "seed/gated/supplier-review-mark.svg",
      alt_text: "Supplier review logo",
      license_status: "licensed",
      usage_scope: "gated_alcohol",
      depicts_alcohol_or_tobacco: true,
      needs_supplier_clearance: true
    )

    # Partial bundle omits age_gate_21, needs_supplier_clearance, and depicts_alcohol_or_tobacco
    partial_bundle = {
      "media_assets" => [
        {
          "object_key" => clearance_asset.object_key,
          "alt_text" => "Updated supplier review alt text"
        }
      ],
      "brands" => [
        {
          "slug" => gated_na.slug,
          "brand_category_slug" => "non-alcoholic",
          "name" => "Synthetic Zero Malt Updated",
          "summary" => "Updated summary on partial re-run.",
          "territory_slugs" => [ "guam-hq" ]
        },
        {
          "slug" => "synthetic-new-unspecified-na",
          "brand_category_slug" => "non-alcoholic",
          "name" => "Synthetic New Unspecified NA",
          "territory_slugs" => [ "guam-hq" ]
        }
      ]
    }

    described_class.load!(bundle_data: partial_bundle, env: { "PLATFORM_MODE" => "preview" })

    gated_na.reload
    expect(gated_na.name).to eq("Synthetic Zero Malt Updated")
    expect(gated_na.age_gate_21).to be(true)

    # Newly created brand with omitted age_gate_21 fails closed to true
    expect(Brand.find_by!(slug: "synthetic-new-unspecified-na").age_gate_21).to be(true)

    clearance_asset.reload
    expect(clearance_asset.alt_text).to eq("Updated supplier review alt text")
    expect(clearance_asset.needs_supplier_clearance).to be(true)
    expect(clearance_asset.depicts_alcohol_or_tobacco).to be(true)
  end

  describe "hero mosaic (open-safe invariant)" do
    def mosaic_media(key, **flags)
      {
        "object_key" => "seed/mosaic/#{key}.jpg",
        "public_url" => "https://media.shimizu-technology.com/seed/mosaic/#{key}.jpg",
        "alt_text" => "Synthetic #{key}",
        "license_status" => "licensed",
        "usage_scope" => "archival_corporate"
      }.merge(flags.transform_keys(&:to_s))
    end

    def mosaic_bundle(extra_media)
      {
        "media_assets" => [ mosaic_media("harmon", usage_scope: "open_corporate"), mosaic_media("founder"), extra_media ].compact,
        "site_settings" => {
          "hero_mosaic_target_media_object_key" => "seed/mosaic/harmon.jpg",
          "hero_mosaic_tiles" => [
            { "media_object_key" => "seed/mosaic/founder.jpg", "focal_point" => "50% 30%" },
            *(extra_media ? [ { "media_object_key" => extra_media["object_key"] } ] : [])
          ]
        }
      }
    end

    it "loads an ordered mosaic, the target photo and shows_minors" do
      result = described_class.load!(bundle_data: mosaic_bundle(mosaic_media("racks", shows_minors: false)))

      expect(result[:counts]["hero_mosaic_tiles"]).to eq(2)
      expect(HeroMosaicTile.ordered.map { |t| t.media_asset.object_key }).to eq(
        [ "seed/mosaic/founder.jpg", "seed/mosaic/racks.jpg" ]
      )
      expect(HeroMosaicTile.ordered.first.focal_point).to eq("50% 30%")
      expect(SiteSetting.current.hero_mosaic_target_media.object_key).to eq("seed/mosaic/harmon.jpg")
    end

    {
      "depicts_alcohol_or_tobacco" => { depicts_alcohol_or_tobacco: true },
      "needs_supplier_clearance" => { needs_supplier_clearance: true },
      "shows_minors" => { shows_minors: true },
      "usage_scope gated_alcohol" => { usage_scope: "gated_alcohol" },
      "usage_scope current_guam" => { usage_scope: "current_guam" }
    }.each do |label, flags|
      it "errors and rolls back the whole load when a tile is #{label}" do
        expect do
          described_class.load!(bundle_data: mosaic_bundle(mosaic_media("unsafe", **flags)))
        end.to raise_error(ActiveRecord::RecordInvalid, /can't use this photo because/)

        expect(HeroMosaicTile.count).to eq(0)
        expect(MediaAsset.where(object_key: "seed/mosaic/unsafe.jpg")).to be_empty
      end

      it "errors when the target photo is #{label}" do
        bundle = mosaic_bundle(nil)
        bundle["media_assets"] << mosaic_media("unsafe-target", **flags)
        bundle["site_settings"]["hero_mosaic_target_media_object_key"] = "seed/mosaic/unsafe-target.jpg"

        expect do
          described_class.load!(bundle_data: bundle)
        end.to raise_error(ActiveRecord::RecordInvalid, /can't use this photo because/)
      end
    end
  end

  describe "hero mosaic tile ceiling (same as the admin API)" do
    def ceiling_bundle(count)
      media = Array.new(count) do |i|
        {
          "object_key" => "seed/ceiling/photo-#{i}.jpg",
          "public_url" => "https://media.shimizu-technology.com/seed/ceiling/photo-#{i}.jpg",
          "alt_text" => "Synthetic ceiling photo #{i}",
          "license_status" => "licensed",
          "usage_scope" => "archival_corporate"
        }
      end
      {
        "media_assets" => media,
        "site_settings" => {
          "hero_mosaic_tiles" => media.map { |m| { "media_object_key" => m["object_key"] } }
        }
      }
    end

    it "loads exactly #{HeroMosaicTile::MAX_TILES} tiles" do
      result = described_class.load!(bundle_data: ceiling_bundle(HeroMosaicTile::MAX_TILES))
      expect(result[:counts]["hero_mosaic_tiles"]).to eq(HeroMosaicTile::MAX_TILES)
    end

    it "refuses #{HeroMosaicTile::MAX_TILES + 1} tiles before deleting the saved list" do
      described_class.load!(bundle_data: ceiling_bundle(2))
      expect do
        described_class.load!(bundle_data: ceiling_bundle(HeroMosaicTile::MAX_TILES + 1))
      end.to raise_error(described_class::InvalidBundleError, /cannot exceed/)
      expect(HeroMosaicTile.count).to eq(2)
    end
  end

  describe "homepage open-page slots" do
    it "loads the brands door and team photos and refuses an unsafe one" do
      safe = {
        "object_key" => "seed/slots/racks.jpg",
        "public_url" => "https://media.shimizu-technology.com/seed/slots/racks.jpg",
        "alt_text" => "Synthetic racks",
        "license_status" => "licensed",
        "usage_scope" => "open_corporate"
      }
      described_class.load!(bundle_data: {
        "media_assets" => [ safe ],
        "site_settings" => { "brands_door_media_object_key" => safe["object_key"], "team_media_object_key" => safe["object_key"] }
      })
      expect(SiteSetting.current.brands_door_media.object_key).to eq(safe["object_key"])
      expect(SiteSetting.current.team_media.object_key).to eq(safe["object_key"])

      unsafe = safe.merge("object_key" => "seed/slots/kids.jpg", "public_url" => "https://media.shimizu-technology.com/seed/slots/kids.jpg", "shows_minors" => true)
      expect do
        described_class.load!(bundle_data: {
          "media_assets" => [ unsafe ],
          "site_settings" => { "team_media_object_key" => unsafe["object_key"] }
        })
      end.to raise_error(ActiveRecord::RecordInvalid, /can't use this photo because/)
      expect(SiteSetting.current.team_media.object_key).to eq(safe["object_key"])
    end
  end

  describe "company crests" do
    it "refuses a crest that breaks the open-page rule" do
      crest = {
        "object_key" => "seed/crests/kids-crest.png",
        "public_url" => "https://media.shimizu-technology.com/seed/crests/kids-crest.png",
        "alt_text" => "Synthetic crest",
        "license_status" => "licensed",
        "usage_scope" => "open_corporate",
        "needs_supplier_clearance" => true
      }
      expect do
        described_class.load!(bundle_data: {
          "media_assets" => [ crest ],
          "branches" => [
            {
              "slug" => "american-samoa-sopac",
              "name" => "SoPac Inc. · American Samoa",
              "territory_code" => "AS",
              "timezone" => "Pacific/Pago_Pago",
              "crest_media_object_key" => crest["object_key"]
            }
          ]
        })
      end.to raise_error(ActiveRecord::RecordInvalid, /can't use this photo because/)
    end
  end

  describe "p1.14 desks, leadership and milestone enrichment" do
    def open_media(key, **flags)
      {
        "object_key" => "seed/p114/#{key}.jpg",
        "public_url" => "https://media.shimizu-technology.com/seed/p114/#{key}.jpg",
        "alt_text" => "Synthetic #{key} photo",
        "license_status" => "needs_rights",
        "usage_scope" => "archival_corporate",
        "depicts_alcohol_or_tobacco" => false,
        "needs_supplier_clearance" => false,
        "shows_minors" => false
      }.merge(flags.transform_keys(&:to_s))
    end

    before do
      described_class.load!(bundle_data: valid_bundle)
    end

    it "loads desks and leadership, and patches a stop without clearing what the patch omits" do
      stop = HistoryMilestone.first
      original = stop.attributes.slice("title", "body", "year_label", "media_id")

      result = described_class.load!(bundle_data: {
        "media_assets" => [ open_media("portrait"), open_media("stop-photo") ],
        "leadership_profiles" => [
          { "slug" => "leader-one", "name" => "Synthetic Leader", "title" => "General Manager",
            "photo_media_object_key" => "seed/p114/portrait.jpg", "position" => 1 }
        ],
        "contact_desks" => [
          { "slug" => "desk-one", "name" => "Synthetic Desk", "branch_slug" => "guam-hq",
            "brand_category_slugs" => %w[beer], "phone" => "+1 671 000 0101", "is_demo_placeholder" => true },
          { "slug" => "desk-two", "name" => "Main line desk", "branch_slug" => "guam-hq", "uses_main_line" => true }
        ],
        "history_milestones" => [
          { "era_slug" => stop.era_slug, "photo_media_object_key" => "seed/p114/stop-photo.jpg",
            "facts" => [ "Synthetic fact one.", "Synthetic fact two." ] }
        ]
      })

      expect(result[:counts]).to include("leadership_profiles" => 1, "contact_desks" => 2, "history_milestones" => 1)
      expect(LeadershipProfile.find_by!(slug: "leader-one").photo_media.object_key).to eq("seed/p114/portrait.jpg")
      expect(ContactDesk.find_by!(slug: "desk-one")).to have_attributes(is_demo_placeholder: true, brand_category_slugs: %w[beer])

      stop.reload
      expect(stop.attributes.slice("title", "body", "year_label", "media_id")).to eq(original)
      expect(stop.photo_media.object_key).to eq("seed/p114/stop-photo.jpg")
      expect(stop.facts).to eq([ "Synthetic fact one.", "Synthetic fact two." ])
    end

    { "shows_minors" => { shows_minors: true }, "needs_supplier_clearance" => { needs_supplier_clearance: true } }.each do |label, flags|
      it "rolls back the whole load when a leadership or milestone photo is #{label}" do
        expect do
          described_class.load!(bundle_data: {
            "media_assets" => [ open_media("unsafe", **flags) ],
            "leadership_profiles" => [
              { "slug" => "leader-unsafe", "name" => "Synthetic", "title" => "Title",
                "photo_media_object_key" => "seed/p114/unsafe.jpg" }
            ]
          })
        end.to raise_error(ActiveRecord::RecordInvalid, /can't use this photo because/)
        expect(LeadershipProfile.exists?(slug: "leader-unsafe")).to be(false)

        expect do
          described_class.load!(bundle_data: {
            "media_assets" => [ open_media("unsafe", **flags) ],
            "history_milestones" => [
              { "era_slug" => HistoryMilestone.first.era_slug, "photo_media_object_key" => "seed/p114/unsafe.jpg" }
            ]
          })
        end.to raise_error(ActiveRecord::RecordInvalid, /can't use this photo because/)
      end
    end

    it "refuses demo placeholder desks in production" do
      expect do
        described_class.load!(
          bundle_data: { "contact_desks" => [
            { "slug" => "demo-desk", "name" => "Demo", "branch_slug" => "guam-hq", "is_demo_placeholder" => true }
          ] },
          env: { "PLATFORM_MODE" => "production" }
        )
      end.to raise_error(described_class::ProductionSafetyError, /demo placeholder/)
    end
  end

  describe "production safety guard" do
    it "hard-refuses is_sample=true items when PLATFORM_MODE=production" do
      sample_bundle = valid_bundle.deep_dup
      sample_bundle["brands"][0]["is_sample"] = true

      expect do
        described_class.load!(bundle_data: sample_bundle, env: { "PLATFORM_MODE" => "production" })
      end.to raise_error(described_class::ProductionSafetyError, /is_sample=true/)

      expect(Brand.where(slug: "seed-island-lager").exists?).to be(false)
    end

    it "hard-refuses placeholder, needs_rights, or needs_supplier_clearance media when DB marker is production" do
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "production")

      %w[placeholder needs_rights].each do |status|
        bundle = valid_bundle.deep_dup
        bundle["media_assets"][0]["license_status"] = status

        expect do
          described_class.load!(bundle_data: bundle, env: { "PLATFORM_MODE" => "preview" })
        end.to raise_error(described_class::ProductionSafetyError, /unserveable media_asset/)
      end

      clearance_bundle = valid_bundle.deep_dup
      clearance_bundle["media_assets"][0]["needs_supplier_clearance"] = true

      expect do
        described_class.load!(bundle_data: clearance_bundle, env: { "PLATFORM_MODE" => "preview" })
      end.to raise_error(described_class::ProductionSafetyError, /needs_supplier_clearance=true/)
    end
  end
end

RSpec.describe CmsMediaUploader do
  it "uploads local web media files to AWS_S3_MEDIA_BUCKET with controlled prefix and returns CDN/S3 URLs" do
    uploaded_calls = []
    stub_client = instance_double("Aws::S3::Client")
    allow(stub_client).to receive(:put_object) do |args|
      uploaded_calls << args
      true
    end

    Dir.mktmpdir do |dir|
      FileUtils.mkdir_p(File.join(dir, "hero"))
      File.binwrite(File.join(dir, "hero", "harmon.jpg"), "\xFF\xD8\xFF\xE0fakejpg")
      File.write(File.join(dir, "crest.svg"), "<svg></svg>")
      File.write(File.join(dir, "ignored.txt"), "should not upload")

      manifest = described_class.upload_directory!(
        directory: dir,
        prefix: "ambros-poc/v1",
        s3_client: stub_client,
        env: {
          "AWS_S3_MEDIA_BUCKET" => "ambros-media-preview",
          "AWS_REGION" => "ap-southeast-1",
          "MEDIA_CDN_BASE_URL" => "https://media.shimizu-technology.com"
        }
      )

      expect(manifest.size).to eq(2)
      expect(uploaded_calls.map { |c| c[:bucket] }.uniq).to eq([ "ambros-media-preview" ])
      expect(manifest.map { |m| m[:object_key] }).to eq([
        "ambros-poc/v1/crest.svg",
        "ambros-poc/v1/hero/harmon.jpg"
      ])
      expect(manifest.map { |m| m[:public_url] }).to eq([
        "https://media.shimizu-technology.com/ambros-poc/v1/crest.svg",
        "https://media.shimizu-technology.com/ambros-poc/v1/hero/harmon.jpg"
      ])
    end
  end

  it "rejects path traversal prefixes" do
    Dir.mktmpdir do |dir|
      expect do
        described_class.upload_directory!(
          directory: dir,
          prefix: "../escape",
          s3_client: double("S3"),
          env: { "AWS_S3_MEDIA_BUCKET" => "ambros-media-preview" }
        )
      end.to raise_error(described_class::Error, /Invalid media upload prefix/)
    end
  end
end
