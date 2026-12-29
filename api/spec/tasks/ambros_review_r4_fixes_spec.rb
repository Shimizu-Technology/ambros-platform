require "rails_helper"
require "rake"
require "stringio"

RSpec.describe "ambros:review_r4_fixes" do
  around do |example|
    original = ENV.to_hash.slice("PLATFORM_MODE", "DRY_RUN")
    ENV["PLATFORM_MODE"] = "preview"
    ENV["DRY_RUN"] = "0"
    Rake.with_application do
      Rake::Task.define_task(:environment)
      load Rails.root.join("lib/tasks/ambros_review_r4_fixes.rake")
      example.run
    end
  ensure
    %w[PLATFORM_MODE DRY_RUN].each { |key| ENV[key] = original[key] }
  end

  let(:marker) { "preview" }
  let(:branch) do
    Branch.find_or_create_by!(slug: "guam-hq") do |record|
      record.assign_attributes(name: "Sample HQ", timezone: "Pacific/Guam", territory_code: "GU")
    end
  end

  before do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.ensure!(marker)
  end

  def run_task
    task = Rake::Task["ambros:review_r4_fixes"]
    task.reenable
    task.invoke
  end

  let(:stop) do
    { era_slug: "1982-one-million-cases", year_label: "1977–1983", title: "Exports", body: "Sample.",
      stop_location: "Guam & Chuuk (FSM)", map_stop: "micronesia" }
  end
  let(:jobs) do
    AmbrosReviewR4Fixes::JOB_NOTES.map do |slug, note|
      { slug: slug, title: "Sample", summary: "Sample job.", compensation_note: note, branch_slug: branch.slug }
    end
  end

  it "identifies the database first, rejects invalid modes and refuses production" do
    ENV["DRY_RUN"] = "yes"
    expect { run_task }.to raise_error(SystemExit)
    ENV["DRY_RUN"] = "0"
    ENV["PLATFORM_MODE"] = "production"
    expect { expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError) }.to output(/\ADatabase host=.+ database=/).to_stdout
  end

  context "with a production database marker" do
    let(:marker) { "production" }

    it "refuses to apply even in preview mode" do
      expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
    end
  end

  it "previews by default, writes once and leaves revised fields alone" do
    settings = SiteSetting.ensure_defaults!
    settings.update!(hero_eyebrow: "A Guam family business, founded 1949")
    milestone = HistoryMilestone.create!(stop)
    postings = jobs.map do |attrs|
      job = JobPosting.find_or_initialize_by(slug: attrs[:slug])
      job.update!(attrs.except(:branch_slug).merge(branch: branch, employment_type: "full_time"))
      job
    end
    ENV.delete("DRY_RUN")
    expect { run_task }.to output(/Would update JobPosting.*6 field\(s\) would change/m).to_stdout
    expect(postings.map { |job| job.reload.compensation_note }).to eq(jobs.pluck(:compensation_note))
    expect(milestone.reload.stop_location).to eq(stop[:stop_location])
    expect(settings.reload.hero_eyebrow).to include("1949")

    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/6 field\(s\) changed/).to_stdout
    expect(postings.map { |job| job.reload.compensation_note }).to all(be_nil)
    expect(milestone.reload.stop_location).to eq("Guam & Micronesia")
    expect(settings.reload.hero_eyebrow).to eq("A Guam family business")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
    postings.first.update!(compensation_note: "Staff note")
    milestone.update!(stop_location: "Staff location")
    settings.update!(hero_eyebrow: "Staff heading")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  it "keeps repeat bundle loads and the nightly refresh from restoring old values" do
    reward_category("beer")
    bundle = { job_postings: jobs, history_milestones: [ stop ], site_settings: { hero_eyebrow: "A Guam family business, founded 1949" } }
    2.times { CmsSeedBundleLoader.load!(bundle_data: bundle) }
    PreviewDemoRefresh.call(env: { "PLATFORM_MODE" => "preview", "SANDBOX_OTP_ALLOWLIST" => demo_phone(41) }, out: StringIO.new)
    expect(JobPosting.where(slug: jobs.pluck(:slug)).pluck(:compensation_note)).to eq([ nil ] * jobs.size)
    expect(HistoryMilestone.find_by!(era_slug: stop[:era_slug]).stop_location).to eq("Guam & Micronesia")
    expect(SiteSetting.current.hero_eyebrow).to eq("A Guam family business")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end
end
