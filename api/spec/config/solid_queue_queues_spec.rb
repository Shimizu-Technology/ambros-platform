require "rails_helper"

# Slice M-Q1: photo processing runs on its own one-thread `media` worker, so two large decodes
# never run at once on the 512 MB instance. The general worker can't use "*" (it would take photo
# jobs too), so it lists its queues, and every job and recurring task must land on one of them.
RSpec.describe "Solid Queue queues" do
  around do |example|
    with_solid_queue_adapter { example.run }
  end

  # The processes a deployed service configures at boot (RAILS_ENV=production in both modes).
  def production_processes
    allow(Rails).to receive(:env).and_return(ActiveSupport::EnvironmentInquirer.new("production"))
    config = SolidQueue::Configuration.new(mode: :async, standalone: false)
    expect(config.valid?).to be(true), config.errors.full_messages.join(", ")
    config.configured_processes
  ensure
    allow(Rails).to receive(:env).and_call_original
  end

  def production_workers
    production_processes.select { |process| process.kind == :worker }.map(&:attributes)
  end

  def workers_for(queue)
    production_workers.select { |worker| Array(worker[:queues]).include?(queue) }
  end

  it "processes photos on the media queue, with exactly one thread" do
    expect(MediaProcessingJob.new.queue_name).to eq("media")
    media = workers_for("media")
    expect(media.size).to eq(1)
    expect(media.first).to include(threads: 1)
    expect(Array(media.first[:queues])).to eq([ "media" ])
  end

  it "never lets a worker take every queue, which would run photos on the general threads too" do
    expect(production_workers.flat_map { |worker| Array(worker[:queues]) }).not_to include("*")
  end

  it "keeps the one media thread whatever JOB_THREADS says" do
    allow(ENV).to receive(:fetch).and_call_original
    allow(ENV).to receive(:fetch).with("JOB_THREADS", 2).and_return("6")
    expect(workers_for("media").first).to include(threads: 1)
    expect(workers_for("default").first).to include(threads: 6)
  end

  it "builds QR card files on their own one-thread worker, apart from photos (slice Q6)" do
    expect(RewardQrPrintJob.new.queue_name).to eq("qr_print")
    workers = workers_for("qr_print")
    expect(workers.size).to eq(1)
    expect(workers.first).to include(threads: 1)
    expect(Array(workers.first[:queues])).to eq([ "qr_print" ])
  end

  it "runs staff alert emails and their delivery records on the general worker, never the photo one" do
    [ StaffAlertJob, RecordStaffAlertDeliveryJob ].each do |job|
      queue = job.new.queue_name
      workers = workers_for(queue)
      expect(workers.size).to eq(1), "#{job} (queue #{queue.inspect}) has #{workers.size} workers"
      expect(Array(workers.first[:queues])).not_to include("media")
    end
  end

  it "sends mail queued with deliver_later on the general worker" do
    expect(ActionMailer::Base.deliver_later_queue_name.to_s).to eq("default")
  end

  it "gives every job class and recurring task exactly one worker" do
    Rails.application.eager_load!
    queues = ApplicationJob.descendants.map { |job| job.new.queue_name }
    queues << SolidQueue::RecurringJob.new.queue_name
    # Mail sent later (deliver_later) too.
    queues << ActionMailer::Base.deliver_later_queue_name.to_s
    scheduler = production_processes.find { |process| process.kind == :scheduler }
    queues += scheduler.attributes[:recurring_tasks].map(&:queue_name).compact

    queues.uniq.each do |queue|
      expect(workers_for(queue).size).to eq(1), "queue #{queue.inspect} has #{workers_for(queue).size} workers"
    end
  end
end
