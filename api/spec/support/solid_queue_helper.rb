# Helpers for specs that exercise the real Solid Queue tables instead of the :test adapter.
module SolidQueueHelper
  def with_solid_queue_adapter
    original_adapter = ActiveJob::Base.queue_adapter
    ActiveJob::Base.queue_adapter = :solid_queue
    yield
  ensure
    ActiveJob::Base.queue_adapter = original_adapter
  end

  # Does one pass of what the dispatcher and a worker do: moves due scheduled jobs to ready, then
  # claims and performs every ready job. Returns the errors jobs raised; like a real worker, Solid
  # Queue records each one as a failed execution.
  def work_off_solid_queue!
    process = SolidQueue::Process.register(
      kind: "Worker", pid: ::Process.pid, hostname: "spec", name: "spec-worker-#{SecureRandom.hex(4)}"
    )
    SolidQueue::ScheduledExecution.dispatch_next_batch(500)

    errors = []
    SolidQueue::ReadyExecution.claim("*", 500, process.id).each do |claimed|
      claimed.perform
    rescue StandardError => e
      errors << e
    end
    errors
  ensure
    process&.destroy!
  end
end

RSpec.configure do |config|
  config.include SolidQueueHelper
end
