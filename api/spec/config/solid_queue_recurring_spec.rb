require "rails_helper"

# config/recurring.yml loaded the way the deployed API loads it. Preview and production both boot
# with RAILS_ENV=production (PLATFORM_MODE tells them apart), so both read its production section.
RSpec.describe "Solid Queue recurring schedule" do
  around do |example|
    with_solid_queue_adapter { example.run }
  end

  def stub_platform_mode_env(mode)
    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("PLATFORM_MODE").and_return(mode)
  end

  # Builds the configuration a deployed service builds at boot, with PLATFORM_MODE as given.
  def production_configuration(platform_mode:)
    stub_platform_mode_env(platform_mode)
    allow(Rails).to receive(:env).and_return(ActiveSupport::EnvironmentInquirer.new("production"))
    config = SolidQueue::Configuration.new(mode: :async, standalone: false)
    processes = config.configured_processes
    valid = config.valid?
    [ processes, valid, config.errors.full_messages ]
  ensure
    allow(Rails).to receive(:env).and_call_original
  end

  def production_tasks(platform_mode:)
    processes, = production_configuration(platform_mode: platform_mode)
    processes.find { |process| process.kind == :scheduler }.attributes[:recurring_tasks].index_by(&:key)
  end

  let!(:branch) do
    Branch.create!(slug: "guam-recurring-spec", name: "Guam Recurring Spec", territory_code: "GU",
                   timezone: "Pacific/Guam", active: true)
  end

  let!(:posting) do
    JobPosting.create!(branch: branch, slug: "recurring-spec-role", title: "Synthetic Recurring Role",
                       employment_type: "full_time", summary: "Recurring job spec posting.", status: "open")
  end

  def create_application(name:, retain_until:, legal_hold_at: nil, created_at: Time.current)
    application = JobApplication.create!(
      job_posting: posting, branch: branch, applicant_full_name: name,
      applicant_email: "#{name.parameterize}@example.test", applicant_phone: "+1 (671) 000-0199",
      answers_json: [], consent_attested: true, consent_attested_at: 13.months.ago,
      privacy_notice_version: "2026-12-v1", retain_until: retain_until,
      legal_hold_at: legal_hold_at, legal_hold_reason: legal_hold_at && "Synthetic hold"
    )
    application.update_columns(created_at: created_at)
    application
  end

  # The service's PLATFORM_MODE plus the matching database marker.
  def set_platform_mode(mode)
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: mode)
    stub_platform_mode_env(mode)
  end

  def enqueue_scheduled_run(key, platform_mode:, at: Time.utc(2027, 1, 2, 3))
    production_tasks(platform_mode: platform_mode).fetch(key).enqueue(at: at)
  end

  it "loads recurring.yml and queue.yml into a valid in-Puma configuration with a scheduler" do
    %w[preview production].each do |mode|
      processes, valid, errors = production_configuration(platform_mode: mode)

      expect(errors).to be_empty
      expect(valid).to be(true)
      # General, photos (media) and QR card files (qr_print, slice Q6).
      expect(processes.map(&:kind)).to contain_exactly(:dispatcher, :worker, :worker, :worker, :scheduler)
    end
  end

  it "polls for ready jobs every second and dispatches scheduled jobs every 5 seconds" do
    processes, = production_configuration(platform_mode: "preview")

    workers = processes.select { |process| process.kind == :worker }.map(&:attributes)
    expect(workers).to all(include(polling_interval: 1))
    expect(workers.find { |worker| Array(worker[:queues]).include?("default") }).to include(threads: 2)
    expect(processes.find { |process| process.kind == :dispatcher }.attributes).to include(polling_interval: 5)
  end

  it "registers each recurring job with its class, queue and daily UTC schedule" do
    tasks = production_tasks(platform_mode: "preview")

    expect(tasks.keys).to include("careers_retention_purge", "preview_pii_purge", "clear_solid_queue_finished_jobs")
    expect(tasks.values).to all(be_valid)

    careers = tasks.fetch("careers_retention_purge")
    expect(careers).to have_attributes(class_name: "CareersRetentionPurgeJob", queue_name: "default",
                                       schedule: "every day at 3am")
    expect(careers.next_time_after(Time.utc(2027, 1, 1, 12))).to eq(Time.utc(2027, 1, 2, 3))

    preview = tasks.fetch("preview_pii_purge")
    expect(preview).to have_attributes(class_name: "PreviewPiiPurgeJob", queue_name: "default",
                                       schedule: "every day at 4am")
    expect(preview.next_time_after(Time.utc(2027, 1, 1, 12))).to eq(Time.utc(2027, 1, 2, 4))

    cleanup = tasks.fetch("clear_solid_queue_finished_jobs")
    expect(cleanup.command).to include("SolidQueue::Job.clear_finished_in_batches")
    expect(cleanup.next_time_after(Time.utc(2027, 1, 1, 12, 30))).to eq(Time.utc(2027, 1, 1, 13, 12))
  end

  it "polls HåfaPass every 15 minutes in both modes (p2.02)" do
    %w[preview production].each do |mode|
      poll = production_tasks(platform_mode: mode).fetch("hafapass_poll")
      expect(poll).to have_attributes(class_name: "HafapassPollJob", queue_name: "default", schedule: "every 15 minutes")
      expect(poll).to be_valid
      expect(poll.next_time_after(Time.utc(2027, 1, 1, 12, 1))).to eq(Time.utc(2027, 1, 1, 12, 15))
    end
  end

  it "expires uncollected Rewards pickups hourly in both modes (p2.06)" do
    %w[preview production].each do |mode|
      expiry = production_tasks(platform_mode: mode).fetch("reward_redemption_expiry")
      expect(expiry).to have_attributes(class_name: "RewardRedemptionExpiryJob", queue_name: "default",
                                        schedule: "every hour at minute 20")
      expect(expiry).to be_valid
      expect(expiry.next_time_after(Time.utc(2027, 1, 1, 12, 30))).to eq(Time.utc(2027, 1, 1, 13, 20))
    end
  end

  it "schedules the preview purge only under PLATFORM_MODE=preview" do
    expect(production_tasks(platform_mode: "preview").keys).to include("preview_pii_purge")

    production_keys = production_tasks(platform_mode: "production").keys
    expect(production_keys).to include("careers_retention_purge", "clear_solid_queue_finished_jobs")
    expect(production_keys).not_to include("preview_pii_purge")
  end

  it "keeps recurring.yml valid YAML before ERB, so plain YAML readers still see every entry" do
    raw = YAML.safe_load(Rails.root.join("config/recurring.yml").read, aliases: true)
    expect(raw.fetch("production").keys).to include("careers_retention_purge", "preview_pii_purge")
  end

  it "has no recurring section for development or test, so local boots never run the purges" do
    config = SolidQueue::Configuration.new(mode: :async, standalone: false)
    expect(config.configured_processes.map(&:kind)).not_to include(:scheduler)
  end

  it "enqueues a scheduled run once, so a second scheduler firing the same run is skipped" do
    run_at = Time.utc(2027, 1, 2, 3)

    first = enqueue_scheduled_run("careers_retention_purge", platform_mode: "production", at: run_at)
    second = enqueue_scheduled_run("careers_retention_purge", platform_mode: "production", at: run_at)

    expect(first).to be_a(CareersRetentionPurgeJob)
    expect(second).to be(false)
    expect(SolidQueue::Job.where(class_name: "CareersRetentionPurgeJob").count).to eq(1)
    expect(SolidQueue::RecurringExecution.where(task_key: "careers_retention_purge", run_at: run_at).count).to eq(1)
  end

  describe "runs through the queue" do
    it "still refuses the preview purge if it is enqueued on a production service: the run fails, nothing is deleted" do
      set_platform_mode("production")
      old_application = create_application(name: "Synthetic Old Applicant", retain_until: 1.year.from_now,
                                           created_at: 30.days.ago)
      inquiry = Inquiry.create!(kind: "general", branch: branch, contact_name: "Synthetic Inquirer",
                                contact_email: "inquirer@example.test", message: "Synthetic inquiry.")
      inquiry.update_columns(created_at: 30.days.ago)

      PreviewPiiPurgeJob.perform_later
      errors = work_off_solid_queue!

      expect(errors.map(&:class)).to eq([ PreviewPiiPurgeJob::PreviewOnlyOperationError ])
      failed = SolidQueue::FailedExecution.joins(:job).find_by(solid_queue_jobs: { class_name: "PreviewPiiPurgeJob" })
      expect(failed.exception_class).to eq("PreviewPiiPurgeJob::PreviewOnlyOperationError")
      expect(JobApplication.exists?(old_application.id)).to be(true)
      expect(Inquiry.exists?(inquiry.id)).to be(true)
      expect(AuditLog.where(action: "preview.pii_purged")).to be_empty
    end

    it "runs the scheduled preview purge on the preview service" do
      set_platform_mode("preview")
      old_application = create_application(name: "Synthetic Old Applicant", retain_until: 1.year.from_now,
                                           created_at: 30.days.ago)
      recent_application = create_application(name: "Synthetic Recent Applicant", retain_until: 1.year.from_now,
                                              created_at: 2.days.ago)

      enqueue_scheduled_run("preview_pii_purge", platform_mode: "preview", at: Time.utc(2027, 1, 2, 4))
      expect(work_off_solid_queue!).to be_empty

      expect(JobApplication.exists?(old_application.id)).to be(false)
      expect(JobApplication.exists?(recent_application.id)).to be(true)
      expect(AuditLog.where(action: "preview.pii_purged").count).to eq(1)
      expect(SolidQueue::Job.find_by(class_name: "PreviewPiiPurgeJob").finished_at).to be_present
    end

    it "runs the careers retention purge, skips legal holds, and a repeat run deletes nothing more" do
      set_platform_mode("production")
      expired = create_application(name: "Synthetic Expired Applicant", retain_until: 2.days.ago)
      held = create_application(name: "Synthetic Held Applicant", retain_until: 2.days.ago,
                                legal_hold_at: 1.month.ago)
      active = create_application(name: "Synthetic Active Applicant", retain_until: 6.months.from_now)

      enqueue_scheduled_run("careers_retention_purge", platform_mode: "production", at: Time.utc(2027, 1, 2, 3))
      expect(work_off_solid_queue!).to be_empty

      expect(JobApplication.exists?(expired.id)).to be(false)
      expect(JobApplication.exists?(held.id)).to be(true)
      expect(JobApplication.exists?(active.id)).to be(true)

      enqueue_scheduled_run("careers_retention_purge", platform_mode: "production", at: Time.utc(2027, 1, 3, 3))
      expect(work_off_solid_queue!).to be_empty

      audits = AuditLog.where(action: "careers.retention_purge").order(:id)
      expect(audits.map { |audit| audit.metadata_json["purged_count"] }).to eq([ 1, 0 ])
      expect(audits.map { |audit| audit.metadata_json["skipped_legal_hold_count"] }).to eq([ 1, 1 ])
      expect(JobApplication.exists?(held.id)).to be(true)
    end

    it "clears only finished jobs older than a day, with their recurring-execution rows" do
      set_platform_mode("production")
      old_run_at = Time.utc(2027, 1, 1, 3)

      enqueue_scheduled_run("careers_retention_purge", platform_mode: "production", at: old_run_at)
      enqueue_scheduled_run("careers_retention_purge", platform_mode: "production", at: Time.utc(2027, 1, 2, 3))
      PreviewPiiPurgeJob.perform_later # refused under production: stays as a failed job
      work_off_solid_queue!

      old_job, recent_job = SolidQueue::Job.where(class_name: "CareersRetentionPurgeJob").order(:id).to_a
      old_job.update_columns(finished_at: 2.days.ago)
      failed_job = SolidQueue::Job.find_by(class_name: "PreviewPiiPurgeJob")
      expect(failed_job.failed_execution).to be_present
      expect(SolidQueue::RecurringExecution.where(job_id: old_job.id)).to exist

      enqueue_scheduled_run("clear_solid_queue_finished_jobs", platform_mode: "production", at: Time.utc(2027, 1, 3, 13, 12))
      expect(work_off_solid_queue!).to be_empty

      expect(SolidQueue::Job.exists?(old_job.id)).to be(false)
      expect(SolidQueue::RecurringExecution.where(job_id: old_job.id)).not_to exist
      expect(SolidQueue::Job.exists?(recent_job.id)).to be(true)
      expect(SolidQueue::RecurringExecution.where(job_id: recent_job.id)).to exist
      expect(SolidQueue::Job.exists?(failed_job.id)).to be(true)
      expect(SolidQueue::FailedExecution.where(job_id: failed_job.id)).to exist
    end
  end

  it "keeps the rake tasks' perform_now path synchronous: nothing goes through the queue" do
    result = CareersRetentionPurgeJob.perform_now

    expect(result).to include(:purged_count, :skipped_legal_hold_count)
    expect(SolidQueue::Job.count).to eq(0)
  end
end
