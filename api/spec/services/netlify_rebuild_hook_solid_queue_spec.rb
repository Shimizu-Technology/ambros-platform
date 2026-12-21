require "rails_helper"

# The trailing debounce, end to end on the Solid Queue adapter: real CMS saves enqueue persisted,
# scheduled jobs, and the worker runs them once they are due.
RSpec.describe NetlifyRebuildHookService, "on Solid Queue" do
  include ActiveSupport::Testing::TimeHelpers

  let(:valid_hook_url) { "https://api.netlify.com/build_hooks/synthetic123456" }
  let(:calls) { [] }

  around do |example|
    with_solid_queue_adapter { example.run }
  end

  before do
    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("NETLIFY_AMBROS_BUILD_HOOK_URL").and_return(valid_hook_url)
    described_class.http_poster = ->(uri:, reason:) { calls << reason }
  end

  def rebuild_jobs
    SolidQueue::Job.where(class_name: "NetlifyRebuildHookJob")
  end

  it "keeps one job pending through a burst and waits 15 minutes after the last relevant save" do
    freeze_time
    settings = SiteSetting.current
    20.times { |index| settings.update!(hero_headline: "Test #{index}") }
    expect(rebuild_jobs.count).to eq(1)
    expect(rebuild_jobs.first.scheduled_at).to eq(15.minutes.from_now)
    travel 10.minutes
    settings.update!(footer_greeting: "New footer")
    expect(rebuild_jobs.count).to eq(1)

    travel 5.minutes
    expect(work_off_solid_queue!).to be_empty
    expect(calls).to be_empty
    expect(rebuild_jobs.where(finished_at: nil).count).to eq(1)

    travel 9.minutes
    settings.update!(team_media_caption: "Live caption")
    expect(work_off_solid_queue!).to be_empty
    expect(calls).to be_empty

    travel 1.minute
    expect(work_off_solid_queue!).to be_empty
    expect(calls).to eq([ "SiteSetting" ])
    expect(rebuild_jobs.where(finished_at: nil)).to be_empty
  end

  it "replaces a discarded job on the next relevant save" do
    settings = SiteSetting.current
    settings.update!(footer_greeting: "First version")
    rebuild_jobs.delete_all
    settings.update!(footer_greeting: "Second version")
    expect(rebuild_jobs.count).to eq(1)
    travel 16.minutes
    expect(work_off_solid_queue!).to be_empty
    expect(calls).to eq([ "SiteSetting" ])
  end

  it "fires nothing more after an import already rebuilt and keeps one wake-up across imports" do
    2.times do |index|
      result = described_class.rebuild_after_import(reason: "cms:load_seed_bundle") do
        SiteSetting.current.update!(hero_headline: "Import #{index}")
      end
      expect(result[:status]).to eq(:ok)
    end
    expect(rebuild_jobs.count).to eq(1)
    travel 16.minutes
    expect(work_off_solid_queue!).to be_empty
    expect(calls).to eq([ "cms:load_seed_bundle" ] * 2)
    expect(rebuild_jobs.where(finished_at: nil)).to be_empty
  end
end
