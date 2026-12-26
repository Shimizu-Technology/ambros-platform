require "rails_helper"
require "rake"
require "stringio"

RSpec.describe "ambros:review_r2_facts" do
  around do |example|
    original = ENV.to_hash.slice("PLATFORM_MODE", "DRY_RUN")
    ENV["PLATFORM_MODE"] = "preview"
    ENV["DRY_RUN"] = "0"
    Rake.with_application do
      Rake::Task.define_task(:environment)
      load Rails.root.join("lib/tasks/ambros_review_r2_facts.rake")
      example.run
    end
  ensure
    %w[PLATFORM_MODE DRY_RUN].each { |key| ENV[key] = original[key] }
  end

  let(:marker) { "preview" }
  let(:facts) { AmbrosReviewFacts }
  let(:branch) do
    Branch.find_or_create_by!(slug: "guam-hq") do |record|
      record.assign_attributes(name: "Sample HQ", timezone: "Pacific/Guam", territory_code: "GU")
    end
  end
  let(:media_key) { "poc-v1/ambros-brands/bread-and-butter.jpg" }
  let(:old_alt) { "Bread & Butter Wine Soiree tasting showcase (21+)" }
  let(:old_market) { "Majuro & Ebeye (Marshall Islands)" }
  let(:job_attributes) do
    { slug: facts::MARKETING_JOB, title: "Marketing Technician", summary: "Sample role.",
      qualifications: facts::OLD_REQUIREMENTS, is_sample: true }
  end

  before do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.ensure!(marker)
  end

  def run_task
    task = Rake::Task["ambros:review_r2_facts"]
    task.reenable
    task.invoke
  end

  def market(slug, name, group = "fsm")
    ServiceMarket.find_or_initialize_by(slug: slug).tap do |record|
      record.update!(name: name, region_group: group, serving_branch: branch, active: true)
    end
  end

  it "identifies the database before refusing production and rejects invalid modes" do
    ENV["DRY_RUN"] = "false"
    expect { run_task }.to raise_error(SystemExit)
    ENV["DRY_RUN"] = "0"
    ENV["PLATFORM_MODE"] = "production"
    expect { expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError) }.to output(/\ADatabase host=/).to_stdout
  end

  context "with a production database marker" do
    let(:marker) { "production" }

    it "refuses changes even in preview mode" do
      expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
    end
  end

  it "defaults to a dry run with field status, without exposing the old values" do
    ENV.delete("DRY_RUN")
    brand = reward_brand(slug: "angels-ink")
    brand.update!(supplier_name: "Scheid Family Wines", summary: "Staff copy.")
    expect { run_task }.to output(/supplier_name=matched summary=mismatch.*Would update Brand id=#{brand.id} supplier_name/m).to_stdout
    expect(brand.reload.supplier_name).to eq("Scheid Family Wines")
  end

  it "repairs suppliers and their generated descriptions independently and only once" do
    brands = facts::SUPPLIERS.map do |slug, (old, _)|
      reward_brand(slug: slug).tap do |brand|
        brand.update!(supplier_name: old, summary: "Distributed across Ambros Inc.'s Pacific network by #{old}. " \
                                                  "Contact our island sales desk for trade availability and case pack options.")
      end
    end
    run_task
    brands.each do |brand|
      expect(brand.reload.supplier_name).to eq(brand.slug == "conciere" ? "LeVecke Corporation" : nil)
      expect(brand.summary).to be_nil
      expect(brand.og_metadata[:description]).to include("availability on your island")
    end
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
    brands.first.update!(supplier_name: "Staff supplier", summary: "New product.")
    run_task
    expect(brands.first.reload).to have_attributes(supplier_name: "Staff supplier", summary: "New product.")
  end

  it "keeps market IDs, removes unverified routes and leaves edited fields alone" do
    ServiceMarket.where(slug: facts::MAJURO).delete_all
    kosrae = market("fsm-kosrae", "Kosrae (FSM)")
    majuro = market(facts::LEGACY_MAJURO, old_market, "marshall_islands")
    majuro.update!(description: facts::MARKET_DESCRIPTIONS.fetch(facts::MAJURO))
    yap = market("fsm-yap", "Yap")
    yap.update!(description: "Edited.")
    brand = reward_brand
    brand.update!(service_market_ids: [ majuro.id ])
    run_task
    expect(kosrae.reload).not_to be_active
    expect(majuro.reload).to have_attributes(slug: "rmi-majuro", name: "Majuro (Marshall Islands)", description: nil)
    expect(brand.reload.service_market_ids).to eq([ majuro.id ])
    expect(yap.reload.description).to eq("Edited.")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  context "when both Majuro entries exist" do
    let!(:canonical) { market(facts::MAJURO, "Majuro", "marshall_islands") }
    let!(:legacy) { market(facts::LEGACY_MAJURO, old_market, "marshall_islands") }
    let(:yap) { market("fsm-yap", "Yap") }
    let(:brand) { reward_brand }

    before { brand.update!(service_market_ids: [ yap.id, legacy.id ]) }

    it "previews the reference change without writing, then keeps brands in the Majuro filter" do
      both = reward_brand(slug: "both-markets")
      both.update!(service_market_ids: [ canonical.id, legacy.id, yap.id ])
      ENV["DRY_RUN"] = "1"
      expect { run_task }.to output(/Would update Brand id=#{brand.id} service_market_ids/).to_stdout
      expect(legacy.reload).to be_active
      expect(brand.reload.service_market_ids).to eq([ yap.id, legacy.id ])

      ENV["DRY_RUN"] = "0"
      expect { run_task }.to output(/Updated Brand id=#{brand.id} service_market_ids/).to_stdout
      expect(canonical.reload).to be_active
      expect(legacy.reload).not_to be_active
      expect(brand.reload.service_market_ids).to eq([ yap.id, canonical.id ])
      expect(both.reload.service_market_ids).to eq([ canonical.id, yap.id ])
      expect(Brand.for_service_market(canonical.id)).to include(brand, both)
      expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
    end

    it "repairs stranded references after an earlier run and ignores a renamed market" do
      legacy.update!(name: "Edited market")
      run_task
      expect(legacy.reload).to be_active
      expect(brand.reload.service_market_ids).to eq([ yap.id, legacy.id ])
      legacy.update!(name: old_market, active: false)
      run_task
      expect(brand.reload.service_market_ids).to eq([ yap.id, canonical.id ])
    end

    it "rolls back brand and market writes when a later correction fails" do
      job = JobPosting.create!(job_attributes.merge(branch: branch))
      allow_any_instance_of(JobPosting).to receive(:update_columns) do
        expect(brand.reload.service_market_ids).to eq([ yap.id, canonical.id ])
        expect(legacy.reload).not_to be_active
        raise ActiveRecord::StatementInvalid, "synthetic write failure"
      end
      expect { run_task }.to raise_error(ActiveRecord::StatementInvalid)
      expect(legacy.reload).to be_active
      expect(brand.reload.service_market_ids).to eq([ yap.id, legacy.id ])
      expect(job.reload.qualifications).to eq(facts::OLD_REQUIREMENTS)
    end

    it "keeps old bundle references on the canonical market by slug and by ID" do
      legacy.update!(active: false)
      attrs = { slug: brand.slug, name: brand.name, brand_category_slug: brand.brand_category.slug }
      CmsSeedBundleLoader.load!(bundle_data: { brands: [ attrs.merge(service_market_slugs: [ facts::LEGACY_MAJURO ]) ] })
      expect(brand.reload.service_market_ids).to eq([ canonical.id ])
      CmsSeedBundleLoader.load!(bundle_data: { brands: [ attrs.merge(service_market_ids: [ legacy.id, yap.id ]) ] })
      expect(brand.reload.service_market_ids).to eq([ canonical.id, yap.id ])
    end
  end

  it "guards alt text by object key and original text, and leaves unrelated job fields alone" do
    logo = MediaAsset.create!(object_key: media_key, alt_text: old_alt)
    other = MediaAsset.create!(object_key: "poc-v1/ambros-brands/other.jpg", alt_text: old_alt)
    job = JobPosting.create!(job_attributes.merge(branch: branch))
    story = CommunityInitiative.create!(slug: facts::SUPPORT, title: "Support", body: facts::TOURNAMENT)
    run_task
    expect(logo.reload.alt_text).to eq("Bread & Butter Wines logo")
    expect(other.reload.alt_text).to eq(old_alt)
    expect(job.reload.qualifications).to include("valid driver’s license", "weeknights and weekends", "50 lb")
    expect(job.summary).to eq("Sample role.")
    expect(story.reload.body).to include("In 2025")
    logo.update!(alt_text: "Staff alt.")
    job.update!(qualifications: "Revised.")
    story.update!(body: "New story.")
    run_task
    expect(logo.reload.alt_text).to eq("Staff alt.")
    expect(job.reload.qualifications).to eq("Revised.")
    expect(story.reload.body).to eq("New story.")
  end

  it "corrects repeat imports and keeps the same facts through the nightly refresh" do
    reward_category("beer")
    stub_const("AmbrosReviewContent::OLD_VETERAN_BODY", Digest::SHA256.hexdigest("Original story."))
    bundle = {
      media_assets: [ { object_key: media_key, alt_text: old_alt } ],
      service_markets: [
        { slug: facts::LEGACY_MAJURO, name: old_market, region_group: "marshall_islands", serving_branch_slug: branch.slug },
        { slug: "fsm-kosrae", name: "Kosrae (FSM)", region_group: "fsm", serving_branch_slug: branch.slug }
      ],
      brands: [ { slug: "conciere", name: "Synthetic", supplier_name: "Heaven Hill", brand_category_slug: "beer",
                  service_market_slugs: [ facts::LEGACY_MAJURO ] } ],
      community_initiatives: [ { slug: facts::SUPPORT, title: "Support", body: "Original story." } ],
      job_postings: [ job_attributes.merge(branch_slug: branch.slug) ]
    }
    2.times { CmsSeedBundleLoader.load!(bundle_data: bundle) }
    CmsSeedBundleLoader.load!(bundle_data: bundle.slice(:brands))
    expect(ServiceMarket.exists?(slug: facts::LEGACY_MAJURO)).to be(false)
    expect(ServiceMarket.find_by!(slug: "fsm-kosrae")).not_to be_active
    brand = Brand.find_by!(slug: "conciere")
    expect(brand.service_market_ids).to eq([ ServiceMarket.find_by!(slug: facts::MAJURO).id ])
    expect(brand.supplier_name).to eq("LeVecke Beverage Group")
    expect(MediaAsset.find_by!(object_key: media_key).alt_text).to eq("Bread & Butter Wines logo")
    expect(JobPosting.find_by!(slug: facts::MARKETING_JOB).qualifications).to eq(facts::REQUIREMENTS)
    expect(CommunityInitiative.find_by!(slug: facts::SUPPORT).body).to eq(facts::SUPPORT_BODY)
    PreviewDemoRefresh.call(env: { "PLATFORM_MODE" => "preview", "SANDBOX_OTP_ALLOWLIST" => demo_phone(41) }, out: StringIO.new)
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end
end
