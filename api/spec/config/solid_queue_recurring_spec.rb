require "rails_helper"

# config/recurring.yml loaded the way the deployed API loads it. Preview and production both boot
# with RAILS_ENV=production (PLATFORM_MODE tells them apart), so both read its production section.
RSpec.describe "Solid Queue recurring schedule" do
  around do |example|
    with_solid_queue_adapter { example.run }
  end

  def production_configuration
    allow(Rails).to receive(:env).and_return(ActiveSupport::EnvironmentInquirer.new("production"))
    config = SolidQueue::Configuration.new(mode: :async, standalone: false)
    processes = config.configured_processes
    valid = config.valid?
    errors = config.errors.full_messages
    [ processes, valid, errors ]
  ensure
    allow(Rails).to receive(:env).and_call_original
  end

  def production_tasks
    processes, = production_configuration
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

  def set_platform_mode(mode)
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: mode)
    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("PLATFORM_MODE").and_return(mode)
  end

  def enqueue_scheduled_run(key, at: Time.utc(2027, 1, 2, 3))
    production_tasks.fetch(key).enqueue(at: at)
  end

  it "loads recurring.yml and queue.yml into a valid in-Puma configuration with a scheduler" do
    processes, valid, errors = production_configuration

    expect(errors).to be_empty
    expect(valid).to be(true)
    expect(processes.map(&:kind)).to contain_exactly(:dispatcher, :worker, :scheduler)
  end

  it "registers each recurring job with its class, queue and daily UTC schedule" do
    tasks = production_tasks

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

  it "has no recurring section for development or test, so local boots never run the purges" do
    config = SolidQueue::Configuration.new(mode: :async, standalone: false)
    expect(config.configured_processes.map(&:kind)).not_to include(:scheduler)
  end

  it "enqueues a scheduled run once, so a second scheduler firing the same run is skipped" do
    run_at = Time.utc(2027, 1, 2, 3)

    first = enqueue_scheduled_run("careers_retention_purge", at: run_at)
    second = enqueue_scheduled_run("careers_retention_purge", at: run_at)

    expect(first).to be_a(CareersRetentionPurgeJob)
    expect(second).to be(false)
    expect(SolidQueue::Job.where(class_name: "CareersRetentionPurgeJob").count).to eq(1)
    expect(SolidQueue::RecurringExecution.where(task_key: "careers_retention_purge", run_at: run_at).count).to eq(1)
  end

  describe "scheduled runs through the queue" do
    it "refuses the preview purge on a production service: the run fails, nothing is deleted" do
      set_platform_mode("production")
      old_application = create_application(name: "Synthetic Old Applicant", retain_until: 1.year.from_now,
                                           created_at: 30.days.ago)
      inquiry = Inquiry.create!(kind: "general", branch: branch, contact_name: "Synthetic Inquirer",
                                contact_email: "inquirer@example.test", message: "Synthetic inquiry.")
      inquiry.update_columns(created_at: 30.days.ago)

      enqueue_scheduled_run("preview_pii_purge", at: Time.utc(2027, 1, 2, 4))
      errors = work_off_solid_queue!

      expect(errors.map(&:class)).to eq([ PreviewPiiPurgeJob::PreviewOnlyOperationError ])
      failed = SolidQueue::FailedExecution.joins(:job).find_by(solid_queue_jobs: { class_name: "PreviewPiiPurgeJob" })
      expect(failed.exception_class).to eq("PreviewPiiPurgeJob::PreviewOnlyOperationError")
      expect(JobApplication.exists?(old_application.id)).to be(true)
      expect(Inquiry.exists?(inquiry.id)).to be(true)
      expect(AuditLog.where(action: "preview.pii_purged")).to be_empty
    end

    it "runs the preview purge on the preview service" do
      set_platform_mode("preview")
      old_application = create_application(name: "Synthetic Old Applicant", retain_until: 1.year.from_now,
                                           created_at: 30.days.ago)
      recent_application = create_application(name: "Synthetic Recent Applicant", retain_until: 1.year.from_now,
                                              created_at: 2.days.ago)

      enqueue_scheduled_run("preview_pii_purge", at: Time.utc(2027, 1, 2, 4))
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

      enqueue_scheduled_run("careers_retention_purge", at: Time.utc(2027, 1, 2, 3))
      expect(work_off_solid_queue!).to be_empty

      expect(JobApplication.exists?(expired.id)).to be(false)
      expect(JobApplication.exists?(held.id)).to be(true)
      expect(JobApplication.exists?(active.id)).to be(true)

      enqueue_scheduled_run("careers_retention_purge", at: Time.utc(2027, 1, 3, 3))
      expect(work_off_solid_queue!).to be_empty

      audits = AuditLog.where(action: "careers.retention_purge").order(:id)
      expect(audits.map { |audit| audit.metadata_json["purged_count"] }).to eq([ 1, 0 ])
      expect(audits.map { |audit| audit.metadata_json["skipped_legal_hold_count"] }).to eq([ 1, 1 ])
      expect(JobApplication.exists?(held.id)).to be(true)
    end
  end

  it "keeps the rake tasks' perform_now path synchronous: nothing goes through the queue" do
    result = CareersRetentionPurgeJob.perform_now

    expect(result).to include(:purged_count, :skipped_legal_hold_count)
    expect(SolidQueue::Job.count).to eq(0)
  end
end
