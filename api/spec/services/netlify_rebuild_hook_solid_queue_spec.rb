require "rails_helper"

# The trailing debounce, end to end on the Solid Queue adapter: real CMS saves enqueue persisted,
# scheduled jobs, and the worker runs them once they are due.
RSpec.describe NetlifyRebuildHookService, "on Solid Queue" do
  include ActiveSupport::Testing::TimeHelpers

  let(:valid_hook_url) { "https://api.netlify.com/build_hooks/synthetic123456" }
  let(:memory_cache) { ActiveSupport::Cache::MemoryStore.new }
  let(:calls) { [] }

  around do |example|
    with_solid_queue_adapter { example.run }
  end

  before do
    allow(Rails).to receive(:cache).and_return(memory_cache)
    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("NETLIFY_AMBROS_BUILD_HOOK_URL").and_return(valid_hook_url)
    described_class.http_poster = ->(uri:, reason:) { calls << reason }
  end

  def rebuild_jobs
    SolidQueue::Job.where(class_name: "NetlifyRebuildHookJob")
  end

  it "collapses a burst of CMS edits into one build, fired by the last edit's job" do
    milestone = HistoryMilestone.create!(
      era_slug: "solid-queue-debounce", year_label: "1949", stop_location: "East Hagatna",
      title: "Debounce Spec", body: "Synthetic milestone for the debounce spec.", sort_order: 98
    )
    milestone.update!(title: "Debounce Spec, edit 2")
    described_class.trigger_debounced(reason: "Brand")

    expect(rebuild_jobs.count).to eq(3)
    expect(SolidQueue::ScheduledExecution.where(job_id: rebuild_jobs.select(:id)).count).to eq(3)
    expect(calls).to be_empty

    # Nothing is due inside the 60-second window.
    expect(work_off_solid_queue!).to be_empty
    expect(calls).to be_empty

    travel 61.seconds do
      expect(work_off_solid_queue!).to be_empty
    end

    expect(calls).to eq([ "Brand" ])
    expect(rebuild_jobs.where(finished_at: nil)).to be_empty
  end

  it "fires nothing more when execute_now (rake) already rebuilt before the queued job came due" do
    described_class.trigger_debounced(reason: "MediaAsset")
    expect(described_class.execute_now(reason: "cms:load_seed_bundle")).to eq({ triggered: true, status: :ok })

    travel 61.seconds do
      expect(work_off_solid_queue!).to be_empty
    end

    expect(calls).to eq([ "cms:load_seed_bundle" ])
  end
end
