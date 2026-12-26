require "rails_helper"
require "rake"
require "stringio"

RSpec.describe "ambros:review_r2b_data" do
  let(:marker) { "preview" }
  let(:water) { "emergency-typhoon-water-relief" }
  let(:support) { "veteran-island-community-support" }
  let(:meals) { "poc-v1/ambros-site/gmh-meals-2020.jpg" }
  let(:diapers) { "poc-v1/ambros-site/gmh-diaper-donation-2025.jpg" }
  let(:group) { "poc-v1/ambros-mosaic/ambros-leadership-red-shirts.jpg" }
  let(:portrait) { "poc-v1/ambros-mosaic/ambrosio-portrait-guampedia.jpg" }
  let(:group_alt) { "Group of about 14 Ambros managers and family members in matching red Ambros logo shirts, in front of the Harmon headquarters." }
  let(:portrait_alt) { "Black-and-white portrait of the Ambros founder wearing glasses and a suit." }

  around do |example|
    original = ENV.to_hash.slice("PLATFORM_MODE", "DRY_RUN")
    ENV["PLATFORM_MODE"] = "preview"
    ENV["DRY_RUN"] = "0"
    Rake.with_application do
      Rake::Task.define_task(:environment)
      load Rails.root.join("lib/tasks/ambros_review_r2b_data.rake")
      example.run
    end
  ensure
    %w[PLATFORM_MODE DRY_RUN].each { |key| ENV[key] = original[key] }
  end

  before do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.ensure!(marker)
  end

  def run_task
    task = Rake::Task["ambros:review_r2b_data"]
    task.reenable
    task.invoke
  end

  def story(slug, photo)
    CommunityInitiative.create!(slug: slug, title: "Community", body: "Staff story.", media: photo)
  end

  it "prints the database first, refuses production and rejects unknown modes" do
    ENV["DRY_RUN"] = "true"
    expect { run_task }.to raise_error(SystemExit)
    ENV["DRY_RUN"] = "0"
    ENV["PLATFORM_MODE"] = "production"
    expect { expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError) }.to output(/\ADatabase host=.+ database=/).to_stdout
  end

  context "with a production database marker" do
    let(:marker) { "production" }

    it "refuses changes even when configured for preview" do
      expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
    end
  end

  it "previews without writing, then detaches only the two mismatches and keeps the files" do
    lunch = MediaAsset.create!(object_key: meals, alt_text: "Lunch.")
    supplies = MediaAsset.create!(object_key: diapers, alt_text: "Supplies.")
    relief = story(water, lunch)
    veterans = story(support, supplies)
    hospital = story("hospital", lunch)
    ENV.delete("DRY_RUN")
    expect { run_task }.to output(/media_id=matched.*2 field\(s\) would change/m).to_stdout
    expect(relief.reload.media).to eq(lunch)
    expect(veterans.reload.media).to eq(supplies)

    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/2 field\(s\) changed/).to_stdout
    expect(relief.reload).to have_attributes(media: nil, body: "Staff story.")
    expect(veterans.reload.media).to be_nil
    expect(hospital.reload.media).to eq(lunch)
    expect(supplies.reload.alt_text).to eq("Supplies.")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout

    replacement = MediaAsset.create!(object_key: "other/gmh-meals-2020.jpg", alt_text: "Replacement.")
    relief.update!(media: replacement)
    veterans.update!(media: lunch)
    run_task
    expect(relief.reload.media).to eq(replacement)
    expect(veterans.reload.media).to eq(lunch)
  end

  it "repairs the original supplier and its generated summary independently" do
    brand = reward_brand(slug: "conciere")
    brand.update!(supplier_name: "Heaven Hill", summary: "Distributed across Ambros Inc.'s Pacific network by Heaven Hill. " \
                                                        "Contact our island sales desk for trade availability and case pack options.")
    expect { run_task }.to output(/2 field\(s\) changed/).to_stdout
    expect(brand.reload).to have_attributes(supplier_name: "LeVecke Beverage Group", summary: nil)
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  it "updates previous repair values while retaining staff changes on subsequent runs" do
    spirits = reward_brand(slug: "conciere")
    spirits.update!(supplier_name: "LeVecke Corporation", summary: "Edited.")
    wine = reward_brand(slug: "angels-ink")
    wine.update!(supplier_name: nil)
    tea = reward_brand(slug: "arizona-hard")
    tea.update!(supplier_name: "AriZona / AB")
    team = MediaAsset.create!(object_key: group, alt_text: "The Ambros team in matching red shirts outside the Harmon headquarters.")
    founder = MediaAsset.create!(object_key: portrait, alt_text: portrait_alt)
    other = MediaAsset.create!(object_key: "other.jpg", alt_text: group_alt)
    run_task
    expect(spirits.reload).to have_attributes(supplier_name: "LeVecke Beverage Group", summary: "Edited.")
    expect(wine.reload.supplier_name).to eq("Wente Family Estates")
    expect(tea.reload.supplier_name).to be_nil
    expect(team.reload.alt_text).to include("Ten", "red")
    expect(founder.reload.alt_text).to match(/portrait of \w+ \w+ \w+\./)
    expect(other.reload.alt_text).to eq(group_alt)
    [ spirits, wine, tea ].each { |brand| brand.update!(supplier_name: "Staff supplier") }
    [ team, founder ].each { |photo| photo.update!(alt_text: "Staff description.") }
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  it "keeps old bundles corrected on repeat imports and nightly refresh" do
    reward_category("beer")
    bundle = {
      media_assets: [ { object_key: meals, alt_text: "Meals." }, { object_key: diapers, alt_text: "Supplies." },
                      { object_key: group, alt_text: group_alt }, { object_key: portrait, alt_text: portrait_alt } ],
      community_initiatives: [ { slug: water, title: "Water", body: "Relief.", media_object_key: meals },
                               { slug: support, title: "Support", body: "Tournament.", media_object_key: diapers } ],
      brands: { "conciere" => "Heaven Hill", "angels-ink" => "Scheid Family Wines", "arizona-hard" => "AriZona / AB" }.map do |slug, supplier|
        { slug: slug, name: slug, brand_category_slug: "beer", supplier_name: supplier }
      end
    }
    2.times { CmsSeedBundleLoader.load!(bundle_data: bundle) }
    PreviewDemoRefresh.call(env: { "PLATFORM_MODE" => "preview", "SANDBOX_OTP_ALLOWLIST" => demo_phone(41) }, out: StringIO.new)
    expect(CommunityInitiative.where(slug: [ water, support ]).pluck(:media_id)).to eq([ nil, nil ])
    expect(MediaAsset.find_by!(object_key: group).alt_text).to include("Ten")
    expect(MediaAsset.find_by!(object_key: portrait).alt_text).to match(/portrait of \w+ \w+ \w+\./)
    expect(Brand.find_by!(slug: "conciere").supplier_name).to eq("LeVecke Beverage Group")
    expect(Brand.find_by!(slug: "angels-ink").supplier_name).to eq("Wente Family Estates")
    expect(Brand.find_by!(slug: "arizona-hard").supplier_name).to be_nil
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end
end
