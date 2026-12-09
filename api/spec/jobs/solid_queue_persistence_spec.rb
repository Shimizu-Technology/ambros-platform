require "rails_helper"
require "open3"

# The old :async adapter kept jobs in memory, so a restart or deploy dropped them. With Solid Queue
# they are rows in solid_queue_jobs. These specs commit real rows (no transactional rollback), then
# boot a brand-new Rails process, which stands in for the restarted web service (or another Puma
# worker), and have it pick the jobs up.
RSpec.describe "Solid Queue job persistence across a restart" do
  self.use_transactional_tests = false

  let(:hook_url) { "https://api.netlify.com/build_hooks/synthetic123456" }

  def clear_solid_queue_tables!
    SolidQueue::Job.delete_all # cascades to every *_executions table
    SolidQueue::Process.delete_all
    DebounceToken.delete_all
  end

  around do |example|
    clear_solid_queue_tables!
    with_solid_queue_adapter { example.run }
  ensure
    clear_solid_queue_tables!
  end

  # Boots a fresh `bin/rails runner` process, makes every scheduled job due, works the queue off
  # once, and returns what it saw. The build hook is stubbed to print instead of calling Netlify.
  def run_in_restarted_process(env)
    ActiveRecord::Base.connection_pool.disconnect!
    script = <<~RUBY
      require "json"
      ActiveJob::Base.queue_adapter = :solid_queue
      posted = []
      NetlifyRebuildHookService.http_poster = ->(uri:, reason:) { posted << reason; 200 }
      pending = SolidQueue::Job.where(finished_at: nil).order(:id).pluck(:active_job_id)
      process = SolidQueue::Process.register(kind: "Worker", pid: Process.pid, hostname: "spec", name: "restarted-worker")
      SolidQueue::ScheduledExecution.update_all(scheduled_at: 1.second.ago) if ENV["SPEC_MAKE_SCHEDULED_DUE"] == "1"
      SolidQueue::ScheduledExecution.dispatch_next_batch(100)
      claimed = SolidQueue::ReadyExecution.claim("*", 10, process.id)
      claimed.each(&:perform)
      process.destroy!
      puts "RESULT " + { pending: pending, performed: claimed.map { |c| c.job.active_job_id }, posted: posted }.to_json
    RUBY
    output, status = Open3.capture2e({ "RAILS_ENV" => "test" }.merge(env), "bin/rails", "runner", script,
                                     chdir: Rails.root.to_s)
    expect(status).to be_success, output

    JSON.parse(output.lines.grep(/\ARESULT /).last.delete_prefix("RESULT "))
  end

  it "keeps enqueued and scheduled jobs in solid_queue_jobs, and a fresh process runs the due one" do
    ready = NetlifyRebuildHookJob.perform_later(trigger_token: "spec-restart-ready", trigger_reason: "spec")
    scheduled = NetlifyRebuildHookJob.set(wait: 60.seconds)
                                     .perform_later(trigger_token: "spec-restart-scheduled", trigger_reason: "spec")

    expect(SolidQueue::ReadyExecution.joins(:job).where(solid_queue_jobs: { active_job_id: ready.job_id })).to exist
    expect(SolidQueue::ScheduledExecution.joins(:job).where(solid_queue_jobs: { active_job_id: scheduled.job_id }))
      .to exist

    result = run_in_restarted_process("NETLIFY_AMBROS_BUILD_HOOK_URL" => "")

    expect(result["pending"]).to eq([ ready.job_id, scheduled.job_id ])
    expect(result["performed"]).to eq([ ready.job_id ])

    expect(SolidQueue::Job.find_by(active_job_id: ready.job_id).finished_at).to be_present
    still_scheduled = SolidQueue::Job.find_by(active_job_id: scheduled.job_id)
    expect(still_scheduled.finished_at).to be_nil
    expect(still_scheduled.scheduled_at).to be > Time.current
  end

  it "still builds once for the latest edit when the debounced jobs run in another process after a restart" do
    env = { "NETLIFY_AMBROS_BUILD_HOOK_URL" => hook_url }
    first = NetlifyRebuildHookService.trigger_debounced(reason: "Brand", env: env)
    latest = NetlifyRebuildHookService.trigger_debounced(reason: "Announcement", env: env)
    expect(DebounceToken.read(NetlifyRebuildHookService::TOKEN_KEY)).to eq(latest[:trigger_token])

    result = run_in_restarted_process(env.merge("SPEC_MAKE_SCHEDULED_DUE" => "1"))

    first_job_id = SolidQueue::Job.where(class_name: "NetlifyRebuildHookJob").order(:id).first.active_job_id
    expect(result["performed"].size).to eq(2)
    expect(result["performed"]).to include(first_job_id)
    expect(result["posted"]).to eq([ "Announcement" ])
    expect(DebounceToken.read(NetlifyRebuildHookService::TOKEN_KEY)).to be_nil
    expect(first[:trigger_token]).not_to eq(latest[:trigger_token])
  end
end
