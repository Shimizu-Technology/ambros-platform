require "rails_helper"
require "rake"

RSpec.describe "ambros:review_r1_content" do
  around do |example|
    original = ENV.to_hash.slice("PLATFORM_MODE", "DRY_RUN")
    ENV["PLATFORM_MODE"] = "preview"
    ENV["DRY_RUN"] = "0"
    Rake.with_application do
      Rake::Task.define_task(:environment)
      load Rails.root.join("lib/tasks/ambros_review_r1.rake")
      example.run
    end
  ensure
    %w[PLATFORM_MODE DRY_RUN].each { |key| ENV[key] = original[key] }
  end

  let(:marker) { "preview" }

  before do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.ensure!(marker)
  end

  def run_task
    task = Rake::Task["ambros:review_r1_content"]
    task.reenable
    task.invoke
  end

  let(:branch) do
    Branch.find_or_initialize_by(slug: "guam-hq").tap do |hq|
      hq.update!(name: "Synthetic HQ", timezone: "Pacific/Guam", territory_code: "GU",
                 contact_email: AmbrosReviewContent::UNCONFIRMED_EMAILS.fetch(hq.slug),
                 hours_json: AmbrosReviewContent.old_hours("ChST", guam: true))
    end
  end

  it "prints the database first and refuses production mode" do
    ENV["PLATFORM_MODE"] = "production"
    expect { expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError) }.to output(/\ADatabase host=/).to_stdout
  end

  context "with a production marker" do
    let(:marker) { "production" }

    it "refuses writes even in preview mode" do
      expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
    end
  end

  it "lists each field without writing in dry run and only updates once when applied" do
    branch
    ENV["DRY_RUN"] = "1"
    expect { run_task }.to output(/\ADatabase host=.*\n.*Would update Branch .*contact_email.*Would update Branch .*hours_json/m).to_stdout
    expect(branch.reload.hours_json).not_to be_empty
    expect(branch.contact_email).to be_present
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/Updated Branch id=#{branch.id} hours_json/).to_stdout
    expect(branch.reload.hours_json).to eq({})
    expect(branch.contact_email).to be_nil
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  it "preserves edited values, including one changed schedule row and independent arrival dates" do
    hours = branch.hours_json.deep_dup
    hours["office"].first["hours"] = "By appointment"
    branch.update!(contact_email: "office@example.test", hours_json: hours)
    setting = SiteSetting.current
    setting.update!(hero_eyebrow: "Ambros Inc. · Family-owned since 1949", hero_subheadline: "Custom headline")
    batch = reward_brand(slug: "nutrl")
    batch.update!(new_until: Date.new(2027, 3, 9))
    edited = reward_brand(slug: "pokka")
    edited.update!(new_until: Date.new(2027, 3, 10))
    unrelated = reward_brand(slug: "unrelated")
    unrelated.update!(new_until: batch.new_until)
    run_task
    expect(setting.reload.hero_eyebrow).to eq("A Guam family business, founded 1949")
    expect(setting.hero_subheadline).to eq("Custom headline")
    expect(branch.reload.contact_email).to eq("office@example.test")
    expect(branch.hours_json).to eq(hours)
    expect(batch.reload.new_until).to be_nil
    expect(edited.reload.new_until).to eq(Date.new(2027, 3, 10))
    expect(unrelated.reload.new_until).to eq(Date.new(2027, 3, 9))
  end

  it "dates the partnership total, clears the giving duration and preserves story text" do
    recycling = CommunityInitiative.create!(slug: "irecycle-guam", title: "Schools", body: "School recycling.", metric_highlight: "11M+ Cans Recycled")
    giving = CommunityInitiative.create!(slug: "veteran-island-community-support", title: "Community", body: "Local support.", metric_highlight: "75+ Years of Island Giving")
    run_task
    expect(recycling.reload.metric_highlight).to eq("11M+ cans recycled across the partnership by 2016")
    expect(giving.reload.metric_highlight).to be_nil
    expect(giving.body).to eq("Local support.")
  end

  it "matches whole milestone bodies, so a caption edited by staff is left alone" do
    old = "Synthetic copy. Pictured in 1986."
    slug = "1986-family-and-divisions"
    replacement = AmbrosReviewContent::HISTORY.fetch(slug).last
    stub_const("AmbrosReviewContent::HISTORY", { slug => [ Digest::SHA256.hexdigest(old), replacement ] })
    stop = HistoryMilestone.create!(era_slug: slug, body: old, title: "Two divisions", year_label: "1986", stop_location: "Guam")
    run_task
    expect(stop.reload.body).to include("two divisions")
    expect(stop.body).not_to include("Pictured")
    stop.update!(body: "#{old} Revised.")
    run_task
    expect(stop.reload.body).to end_with("Revised.")
  end

  it "updates only the old line and puts both requirements in the shared job summary" do
    old_phone = "+1 (684) 000-0100"
    old_summary = "Synthetic summary."
    stub_const("AmbrosReviewContent::OLD_SOPAC_PHONE", Digest::SHA256.hexdigest(old_phone))
    stub_const("AmbrosReviewContent::OLD_MERCHANDISER_SUMMARY", Digest::SHA256.hexdigest(old_summary))
    island = Branch.find_or_initialize_by(slug: "american-samoa-sopac")
    island.update!(name: "Synthetic island", territory_code: "AS", timezone: "Pacific/Pago_Pago", phone: old_phone)
    job = JobPosting.create!(slug: "merchandiser-guam-hq", title: "Synthetic job", branch: branch, summary: old_summary, employment_type: "full_time")
    run_task
    expect(island.reload.phone).to eq("+1 (684) 699-0472")
    expect(job.reload.summary).to start_with("You need a valid driver’s license and must be able to lift 50 lb.")
    island.update!(phone: "+1 (684) 000-0101")
    job.update!(summary: "Custom summary.")
    run_task
    expect(island.reload.phone).to eq("+1 (684) 000-0101")
    expect(job.reload.summary).to eq("Custom summary.")
  end

  it "does not restore the unconfirmed contacts or schedules from an old bundle" do
    bundle = { branches: [ branch.attributes.slice("name", "slug", "territory_code", "timezone", "contact_email", "hours_json") ] }
    CmsSeedBundleLoader.load!(bundle_data: bundle)
    expect(branch.reload.hours_json).to eq({})
    expect(branch.contact_email).to be_nil
  end
end
