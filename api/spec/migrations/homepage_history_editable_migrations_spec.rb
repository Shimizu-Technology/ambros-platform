require "rails_helper"
require Rails.root.join("db/migrate/20261211200000_add_homepage_words_and_founder_photos_to_site_settings")
require Rails.root.join("db/migrate/20261211200100_add_map_stop_and_big_number_to_history_milestones")
require Rails.root.join("db/migrate/20261211200200_backfill_history_milestone_map_stops")

# Slices W2/W3 migrations. The history backfill must give every stop the map place and big number
# the public site guessed before, so the map shows exactly the same stops after deploy. It only
# writes rows, so its examples run in the usual transaction (the seeds they load roll back too).
RSpec.describe "Homepage and History data migrations (W2/W3)" do
  def migrate(migration, direction)
    ActiveRecord::Migration.suppress_messages { migration.new.migrate(direction) }
  end

  # Today's guess, per stop, as the public map drew it (GuamVillageRouteMap.tsx before W3) for the
  # road's stops as the preview API names them (apps/ambros/src/lib/oceaniaJourney.test.ts).
  ROAD = [
    [ "1949-guam-founding", "1949", "East Hagåtña, Guam", "east_hagatna" ],
    [ "1950-asan-growth", "1950", "Asan, Guam", "asan" ],
    [ "1962-typhoon-karen", "1962–1965", "Ypao Road, Tamuning", "tamuning" ],
    [ "1973-shimizu-family-leadership", "1973", "Tamuning, Guam", "tamuning" ],
    [ "1974-marpac-saipan", "1974", "Saipan, CNMI", "saipan" ],
    [ "1982-one-million-cases", "1977–1983", "Guam & Chuuk (FSM)", "micronesia" ],
    [ "1984-export-wholesaler-of-the-year", "1984", "Anigua, Guam", "anigua" ],
    [ "1990-shimbros-palau", "1990", "Malakal, Koror, Palau", "palau" ],
    [ "2007-irecycle-guam", "2007", "Guam Schools & Villages", "guam_island_wide" ],
    [ "2014-harmon-hq-and-sopac", "2014", "Harmon, Guam & Pago Pago, AS", "harmon_american_samoa" ],
    [ "2023-2024-mawar-and-75th", "2023–2024", "All Four Island Hubs", "all_islands" ]
  ].freeze

  def road_stop!(slug, year, place, index, media: nil)
    HistoryMilestone.create!(era_slug: slug, year_label: year, stop_location: place, title: "Synthetic #{slug}",
                             body: "Synthetic.", sort_order: index * 10, media: media)
  end

  describe "BackfillHistoryMilestoneMapStops" do
    it "gives the current seed data's stops exactly the map places the site guessed (and the seeds now set)" do
      load Rails.root.join("db/seeds.rb")
      seeded = HistoryMilestone.order(:sort_order).pluck(:era_slug, :map_stop)
      HistoryMilestone.update_all(map_stop: nil, big_number: nil, big_number_caption: nil)

      migrate(BackfillHistoryMilestoneMapStops, :up)

      expect(HistoryMilestone.order(:sort_order).pluck(:era_slug, :map_stop)).to eq(
        [ [ "synthetic-stop-01", "asan" ], [ "synthetic-stop-02", nil ], [ "synthetic-stop-03", nil ] ]
      )
      expect(HistoryMilestone.order(:sort_order).pluck(:era_slug, :map_stop)).to eq(seeded)
      expect(HistoryMilestone.where.not(big_number: nil)).to be_empty
    end

    it "reproduces today's map place and big number for every stop on the road" do
      award = MediaAsset.create!(object_key: "media/2026/spec-w3-award-1984-large.webp", alt_text: "Synthetic award",
                                 license_status: "licensed", usage_scope: "archival_corporate")
      ROAD.each_with_index do |(slug, year, place, _), index|
        road_stop!(slug, year, place, index, media: slug.start_with?("1984") ? award : nil)
      end
      road_stop!("1998-hall-of-fame", "1998", "Anigua, Guam", 20)
      road_stop!("future-outpost", "2031", "Somewhere new", 21)

      migrate(BackfillHistoryMilestoneMapStops, :up)

      ROAD.each do |slug, _, _, expected|
        expect(HistoryMilestone.find_by!(era_slug: slug).map_stop).to eq(expected), slug
      end
      expect(HistoryMilestone.find_by!(era_slug: "1998-hall-of-fame").map_stop).to eq("anigua")
      expect(HistoryMilestone.find_by!(era_slug: "future-outpost").map_stop).to be_nil

      plates = HistoryMilestone.where.not(big_number: nil).order(:sort_order).pluck(:era_slug, :big_number, :big_number_caption)
      expect(plates).to eq([
        [ "1949-guam-founding", "500", "cases in the first shipment, sold out in two days" ],
        [ "1984-export-wholesaler-of-the-year", "1984", "Export Wholesaler of the Year" ],
        [ "2023-2024-mawar-and-75th", "100,000+", "cans of drinking water delivered after Typhoon Mawar" ],
        [ "1998-hall-of-fame", "1998", "Guam Business Hall of Fame" ]
      ])
    end

    it "splits the 2014 rule the way the map did, keeps what staff set, and undoes only its own values" do
      harmon = road_stop!("harmon-move", "2013", "Harmon, Guam", 1)
      samoa = road_stop!("sopac-opening", "2013", "Tafuna", 2)
      chosen = road_stop!("1949-chosen", "1949", "East Hagåtña", 3)
      chosen.update_columns(map_stop: "palau", big_number: "7")

      migrate(BackfillHistoryMilestoneMapStops, :up)
      expect([ harmon, samoa, chosen ].map { |m| m.reload.map_stop }).to eq(%w[harmon american_samoa palau])
      expect(chosen.big_number).to eq("7")

      migrate(BackfillHistoryMilestoneMapStops, :down)
      expect([ harmon, samoa, chosen ].map { |m| m.reload.map_stop }).to eq([ nil, nil, "palau" ])
      expect(chosen.big_number).to eq("7")
    end

    it "undoes a backfilled caption only while it's still the backfilled one" do
      founding = road_stop!("1949-guam-founding", "1949", "East Hagåtña", 1)
      mawar = road_stop!("2023-mawar", "2023", "Guam", 2)
      migrate(BackfillHistoryMilestoneMapStops, :up)
      expect(founding.reload.big_number_caption).to eq("cases in the first shipment, sold out in two days")
      founding.update_columns(big_number_caption: "Synthetic caption staff wrote")

      migrate(BackfillHistoryMilestoneMapStops, :down)
      expect(founding.reload).to have_attributes(big_number: nil, big_number_caption: "Synthetic caption staff wrote")
      expect(mawar.reload).to have_attributes(big_number: nil, big_number_caption: nil)
    end
  end

  it "keeps the model's defaults the same as the words the migration fills in" do
    AddHomepageWordsAndFounderPhotosToSiteSettings::COPY.each do |field, text|
      expect(SiteSetting::DEFAULT_ATTRIBUTES.fetch(field)).to eq(text), field.to_s
    end
    expect(SiteSetting::DEFAULT_ATTRIBUTES[:company_cards])
      .to eq(AddHomepageWordsAndFounderPhotosToSiteSettings::COMPANY_CARDS.map { |card| card.transform_keys(&:to_s) })
  end
end

# The site settings migration builds its indexes CONCURRENTLY, which PostgreSQL refuses inside a
# transaction, so this example runs outside the usual one and removes what it made.
RSpec.describe AddHomepageWordsAndFounderPhotosToSiteSettings do
  self.use_transactional_tests = false

  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  def road_stop!(slug, year, place, index, media: nil)
    HistoryMilestone.create!(era_slug: slug, year_label: year, stop_location: place, title: "Synthetic #{slug}",
                             body: "Synthetic.", sort_order: index * 10, media: media)
  end

  # A seeded database (CI's db:prepare) already has the Guam island, synthetic stops and the
  # settings row: this example puts them back as they were and removes only what it made.
  before do
    @guam_before = Branch.find_by(slug: "guam-hq")&.attributes
    @setting_before = SiteSetting.first&.attributes
    @milestone_ids_before = HistoryMilestone.ids
  end

  after do
    HistoryMilestone.where.not(id: @milestone_ids_before).delete_all
    if @guam_before
      Branch.where(id: @guam_before["id"]).update_all(@guam_before.except("id"))
    else
      Branch.where(slug: "guam-hq").delete_all
    end
    if @setting_before
      SiteSetting.where(id: @setting_before["id"]).update_all(@setting_before.except("id"))
    else
      SiteSetting.delete_all
    end
    MediaAsset.where("object_key LIKE 'media/2026/spec-w3-%'").delete_all
  end

  it "fills today's words and cards, the guessed founder photos and a blank Guam address, without overwriting" do
    portrait = MediaAsset.create!(object_key: "media/2026/spec-w3-ambrosio-large.webp", alt_text: "Synthetic portrait",
                                  license_status: "licensed", usage_scope: "archival_corporate")
    family = MediaAsset.create!(object_key: "media/2026/spec-w3-family-large.webp", alt_text: "Synthetic family",
                                license_status: "licensed", usage_scope: "archival_corporate")
    road_stop!("1949-guam-founding", "1949", "East Hagåtña", 1, media: portrait)
    road_stop!("1986-busch-shimizu", "1986", "Anigua", 2, media: family)
    SiteSetting.ensure_defaults!.update_columns(then_now_heading: nil, then_now_lede: nil, then_caption_title: nil,
                                                then_caption_text: "Kept caption", now_caption_title: nil,
                                                now_caption_text: nil, company_cards: nil,
                                                founder_media_id: nil, founder_family_media_id: nil)
    guam = Branch.find_or_initialize_by(slug: "guam-hq")
    guam.assign_attributes(name: "Synthetic Guam", territory_code: "GU", timezone: "Pacific/Guam", phone: "(671) 000-0199")
    guam.save!
    guam.update_columns(address: nil)

    migrate(:up)
    migrate(:up) # a retried deploy changes nothing

    setting = SiteSetting.first
    expect(setting.then_now_heading).to eq("Same family. New address.")
    expect(setting.then_caption_text).to eq("Kept caption")
    expect(setting.ordered_company_cards.map { |c| c["name"] }).to eq([ "Ambros Inc.", "MarPac", "Shimbros", "SoPac" ])
    expect(setting.company_cards).to eq(SiteSetting::DEFAULT_ATTRIBUTES[:company_cards])
    expect([ setting.founder_media_id, setting.founder_family_media_id ]).to eq([ portrait.id, family.id ])
    expect(guam.reload.address).to start_with("Harmon Industrial Park")
    expect(guam.phone).to eq("(671) 000-0199")
  end
end
