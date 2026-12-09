require "rails_helper"
require "open3"

# The old :async adapter kept jobs in memory, so a restart or deploy dropped them. With Solid Queue
# they are rows in solid_queue_jobs. This spec commits real rows (no transactional rollback), then
# boots a brand-new Rails process, which stands in for the restarted web service, and has it pick
# the jobs up.
RSpec.describe "Solid Queue job persistence across a restart" do
  self.use_transactional_tests = false

  def clear_solid_queue_tables!
    SolidQueue::Job.delete_all # cascades to every *_executions table
    SolidQueue::Process.delete_all
  end

  around do |example|
    clear_solid_queue_tables!
    with_solid_queue_adapter { example.run }
  ensure
    clear_solid_queue_tables!
  end

  it "keeps enqueued and scheduled jobs in solid_queue_jobs, and a fresh process runs the due one" do
    ready = NetlifyRebuildHookJob.perform_later(trigger_token: "spec-restart-ready", trigger_reason: "spec")
    scheduled = NetlifyRebuildHookJob.set(wait: 60.seconds)
                                     .perform_later(trigger_token: "spec-restart-scheduled", trigger_reason: "spec")

    expect(SolidQueue::ReadyExecution.joins(:job).where(solid_queue_jobs: { active_job_id: ready.job_id })).to exist
    expect(SolidQueue::ScheduledExecution.joins(:job).where(solid_queue_jobs: { active_job_id: scheduled.job_id }))
      .to exist

    # "Restart": this process lets go of its connections, and a new process boots the app from scratch.
    ActiveRecord::Base.connection_pool.disconnect!
    script = <<~RUBY
      require "json"
      ActiveJob::Base.queue_adapter = :solid_queue
      pending = SolidQueue::Job.where(finished_at: nil).order(:id).pluck(:active_job_id)
      process = SolidQueue::Process.register(kind: "Worker", pid: Process.pid, hostname: "spec", name: "restarted-worker")
      claimed = SolidQueue::ReadyExecution.claim("*", 10, process.id)
      claimed.each(&:perform)
      process.destroy!
      puts "RESULT " + { pending: pending, performed: claimed.map { |c| c.job.active_job_id } }.to_json
    RUBY
    output, status = Open3.capture2e(
      { "RAILS_ENV" => "test", "NETLIFY_AMBROS_BUILD_HOOK_URL" => "" },
      "bin/rails", "runner", script,
      chdir: Rails.root.to_s
    )
    expect(status).to be_success, output

    result = JSON.parse(output.lines.grep(/\ARESULT /).last.delete_prefix("RESULT "))
    expect(result["pending"]).to eq([ ready.job_id, scheduled.job_id ])
    expect(result["performed"]).to eq([ ready.job_id ])

    expect(SolidQueue::Job.find_by(active_job_id: ready.job_id).finished_at).to be_present
    still_scheduled = SolidQueue::Job.find_by(active_job_id: scheduled.job_id)
    expect(still_scheduled.finished_at).to be_nil
    expect(still_scheduled.scheduled_at).to be > Time.current
  end
end
