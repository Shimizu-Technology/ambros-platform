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

  # Boots a fresh `bin/rails runner` process, works the due jobs off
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

  it "builds once for the latest edit when a different process picks up the job" do
    env = { "NETLIFY_AMBROS_BUILD_HOOK_URL" => hook_url }
    travel(-16.minutes) do
      NetlifyRebuildHookService.trigger_debounced(reason: "SiteSetting", env: env)
      NetlifyRebuildHookService.trigger_debounced(reason: "MediaAsset", env: env)
    end

    result = run_in_restarted_process(env)
    expect(result["performed"].size).to eq(1)
    expect(result["posted"]).to eq([ "MediaAsset" ])
  end

  it "prevents a second process from posting the same token while the first POST is in flight" do
    env = { "NETLIFY_AMBROS_BUILD_HOOK_URL" => hook_url, "NETLIFY_AMBROS_DAILY_CAP" => "2" }
    pending = travel(-16.minutes) { NetlifyRebuildHookService.trigger_debounced(reason: "SiteSetting", env: env) }
    token = pending.fetch(:trigger_token)
    # Leave the scheduled job for the second process, simulating duplicate delivery.
    other_worker = nil
    NetlifyRebuildHookService.http_poster = lambda do |**|
      other_worker = run_in_restarted_process(env)
      200
    end

    result = NetlifyRebuildHookService.execute_debounced(trigger_token: token, env: env)
    expect(result[:status]).to eq(:ok)
    expect(other_worker["performed"].size).to eq(1)
    expect(other_worker["posted"]).to be_empty
  end
end
