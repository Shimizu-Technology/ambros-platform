require "rails_helper"

# Slices W2/W3 through the seed bundle: the homepage words, company cards and founder photos, and
# each history stop's map place and big number, travel from preview to production; production
# safety scans the founder photo keys; an older bundle never blanks the HQ address or phone and
# says it needs a fresh export.
RSpec.describe "Seed bundle: homepage and History fields (W2/W3)" do
  let(:memory_storage) { CmsBundleStorage::MemoryAdapter.new }

  before { CmsBundleStorage.adapter = memory_storage }

  def photo(key, **attrs)
    MediaAsset.create!({ object_key: "seed/w2/#{key}.jpg", public_url: "https://media.shimizu-technology.com/seed/w2/#{key}.jpg",
                         alt_text: "Synthetic #{key}", license_status: "licensed", usage_scope: "archival_corporate" }.merge(attrs))
  end

  it "round-trips the new homepage and history fields from export to a production import" do
    portrait = photo("portrait")
    family = photo("family")
    cards = SiteSetting::DEFAULT_ATTRIBUTES[:company_cards].map { |c| c.merge("label" => "#{c['label']} (synthetic)") }
    SiteSetting.ensure_defaults!.update!(then_now_heading: "Synthetic heading", now_caption_text: "Synthetic caption",
                                         company_cards: cards, founder_media: portrait, founder_family_media: family)
    stop = HistoryMilestone.create!(era_slug: "2027-synthetic", year_label: "2027", stop_location: "Dededo", title: "Synthetic",
                             body: "Synthetic.", sort_order: 1, map_stop: "palau", big_number: "2027", big_number_caption: "Synthetic")

    bundle = CmsContentPromoter.export(s3_key: "promotions/w2w3.json", storage_adapter: memory_storage)
    settings = bundle["data"]["site_settings"]
    expect(settings).to include("then_now_heading" => "Synthetic heading", "company_cards" => cards,
                                "founder_media_object_key" => portrait.object_key,
                                "founder_family_media_object_key" => family.object_key)
    expect(bundle["data"]["history_milestones"].find { |m| m["era_slug"] == "2027-synthetic" }).to include("map_stop" => "palau", "big_number" => "2027")

    SiteSetting.current.update_columns(then_now_heading: "Changed", founder_media_id: nil, founder_family_media_id: nil,
                                       company_cards: SiteSetting::DEFAULT_ATTRIBUTES[:company_cards])
    HistoryMilestone.update_all(map_stop: nil, big_number: nil, big_number_caption: nil)

    result = CmsContentPromoter.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
    expect(result[:counts]["site_settings"]).to eq(1)
    expect(result[:warnings]).to eq([])
    setting = SiteSetting.current.reload
    expect(setting).to have_attributes(then_now_heading: "Synthetic heading", now_caption_text: "Synthetic caption",
                                       founder_media_id: portrait.id, founder_family_media_id: family.id)
    expect(setting.ordered_company_cards).to eq(cards)
    expect(stop.reload).to have_attributes(map_stop: "palau", big_number: "2027", big_number_caption: "Synthetic")
  end

  it "does not export a founder photo that no longer passes the open-corporate rule" do
    portrait = photo("flagged-portrait")
    SiteSetting.ensure_defaults!.update!(founder_media: portrait)
    portrait.update_columns(shows_minors: true)

    bundle = CmsContentPromoter.export(s3_key: "promotions/w2w3-flagged.json", storage_adapter: memory_storage)
    expect(bundle["data"]["site_settings"]["founder_media_object_key"]).to be_nil
    expect(bundle["flagged_unpromoted_media"].map { |f| f["field"] }).to include("founder_media_id")
  end

  describe "production safety guard" do
    %w[founder_media_object_key founder_family_media_object_key].each do |field|
      it "refuses site_settings.#{field} pointing at a library photo that isn't cleared for production" do
        photo("uncleared", license_status: "needs_rights")
        expect do
          CmsSeedBundleLoader.load!(
            bundle_data: { "site_settings" => { field => "seed/w2/uncleared.jpg" } },
            env: { "PLATFORM_MODE" => "production" }
          )
        end.to raise_error(CmsSeedBundleLoader::ProductionSafetyError, /site_settings.#{field}/)
      end
    end
  end

  describe "older bundles" do
    # A seeded database (CI's db:prepare) already has the Guam island and synthetic stops; the
    # transaction rolls these changes back.
    let!(:guam) do
      Branch.find_or_initialize_by(slug: "guam-hq").tap do |branch|
        branch.update!(name: "Synthetic Guam", territory_code: "GU", timezone: "Pacific/Guam",
                       address: "Sample address\nTamuning, Guam", phone: "(671) 000-0100")
      end
    end

    before { HistoryMilestone.delete_all }

    it "never blanks the HQ address or phone staff filled in, but takes a new one" do
      CmsSeedBundleLoader.load!(bundle_data: { "branches" => [
        { "slug" => "guam-hq", "name" => "Synthetic Guam", "territory_code" => "GU", "timezone" => "Pacific/Guam", "address" => nil }
      ] })
      expect(guam.reload).to have_attributes(address: "Sample address\nTamuning, Guam", phone: "(671) 000-0100")

      CmsSeedBundleLoader.load!(bundle_data: { "branches" => [
        { "slug" => "guam-hq", "name" => "Synthetic Guam", "territory_code" => "GU", "timezone" => "Pacific/Guam",
          "address" => "New sample address", "phone" => "(671) 000-0200" }
      ] })
      expect(guam.reload).to have_attributes(address: "New sample address", phone: "(671) 000-0200")
    end

    it "warns, in the result and the log, when stops have no map place or the settings no founder photos" do
      allow(Rails.logger).to receive(:warn)
      result = CmsSeedBundleLoader.load!(bundle_data: {
        "history_milestones" => [
          { "era_slug" => "1949-old", "year_label" => "1949", "stop_location" => "X", "title" => "X", "body" => "X" },
          { "era_slug" => "1950-old", "year_label" => "1950", "stop_location" => "X", "title" => "X", "body" => "X" }
        ],
        "site_settings" => { "hero_headline" => "Synthetic headline" }
      })

      expect(result[:warnings].size).to eq(1)
      expect(result[:warnings].first).to include("2 history stops have no map place", "no founder photos", "Re-export")
      expect(Rails.logger).to have_received(:warn).with(/\[CmsSeedBundleLoader\].*Re-export/)
      expect(HistoryMilestone.find_by!(era_slug: "1949-old").map_stop).to be_nil
    end

    it "has no warning for a bundle that carries the new fields" do
      result = CmsSeedBundleLoader.load!(bundle_data: {
        "history_milestones" => [
          { "era_slug" => "1949-new", "year_label" => "1949", "stop_location" => "X", "title" => "X", "body" => "X",
            "map_stop" => "east_hagatna" }
        ],
        "site_settings" => { "founder_media_object_key" => nil, "founder_family_media_object_key" => nil }
      })
      expect(result[:warnings]).to eq([])
      expect(HistoryMilestone.find_by!(era_slug: "1949-new").map_stop).to eq("east_hagatna")
    end
  end
end
