require "rails_helper"

# D-26: failed jobs, recurring tasks that stopped and missing required purges are emailed to
# OPS_ALERT_EMAIL, at most once per problem per 6 hours.
RSpec.describe JobHealthCheck do
  let(:live) { { "PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live", "OPS_ALERT_EMAIL" => "ops@example.test" } }
  let(:now) { Time.utc(2026, 12, 12, 6, 0) }
  let(:sent) { [] }

  before do
    StaffAlertEmail.custom_sender = ->(envelope) { sent << envelope; { status: "delivered", id: "re_1" } }
    SolidQueue::RecurringTask.delete_all
    SolidQueue::Job.delete_all
  end

  after { StaffAlertEmail.custom_sender = nil }

  SCHEDULES = {
    "careers_retention_purge" => [ "CareersRetentionPurgeJob", "every day at 3am" ],
    "consumer_auth_retention" => [ "ConsumerAuthRetentionJob", "every day at 5am" ],
    "reward_qr_print_purge" => [ "RewardQrPrintPurgeJob", "every hour at minute 40" ],
    "reward_redemption_expiry" => [ "RewardRedemptionExpiryJob", "every hour at minute 20" ],
    "email_campaign_due" => [ "EmailCampaignDueJob", "every minute" ]
  }.freeze

  # Every DUTIES task (production's list), each last run a minute before `at` unless named in `runs`
  # (nil: no run on record).
  def schedule_all!(at: now, runs: {})
    SCHEDULES.each do |key, (class_name, schedule)|
      SolidQueue::RecurringTask.create!(key: key, class_name: class_name, schedule: schedule, static: true)
    end
    keep_running!(at, runs: runs)
  end

  # The tasks run on time up to `at`, except those named in `runs`.
  def keep_running!(at, runs: {})
    SCHEDULES.each { |key, (class_name, _)| ran!(key, class_name, runs.fetch(key, at - 1.minute)) }
  end

  def ran!(key, class_name, at)
    return if at.nil?

    job = SolidQueue::Job.create!(queue_name: "default", class_name: class_name, arguments: {})
    SolidQueue::RecurringExecution.create!(job_id: job.id, task_key: key, run_at: at)
  end

  def failed!(class_name, error_class, message)
    job = SolidQueue::Job.create!(queue_name: "default", class_name: class_name, arguments: { "arguments" => [ "owner@example.test" ] })
    SolidQueue::FailedExecution.create!(job_id: job.id, error: { exception_class: error_class, message: message, backtrace: [] })
  end

  def run_at(time, env: live) = described_class.run(now: time, env: env)

  it "does nothing when every task runs on time and nothing failed" do
    schedule_all!
    outcome = run_at(now)
    expect(outcome[:problems]).to be_empty
    expect(sent).to be_empty
  end

  it "emails a daily purge that hasn't run in two days, naming it as legally required, then waits 6 hours" do
    schedule_all!(runs: { "careers_retention_purge" => nil })
    DebounceToken.write!("job_health:last_run:careers_retention_purge", (now - 49.hours).iso8601)

    outcome = run_at(now)
    expect(outcome[:emailed]).to eq([ "stale:careers_retention_purge" ])
    expect(sent.size).to eq(1)
    mail = sent.first
    expect(mail[:to]).to eq([ "ops@example.test" ])
    expect(mail[:subject]).to eq("Ambros API (production): a background job problem")
    expect(mail[:text]).to include("careers_retention_purge hasn't run since 2026-12-10 05:00 UTC",
                                   "runs every 1 day; this alerts after 2 days", "Legally required purge", "29 CFR 1602.14")

    [ 1.hour, 5.hours + 59.minutes ].each do |later|
      keep_running!(now + later, runs: { "careers_retention_purge" => nil })
      run_at(now + later)
    end
    expect(sent.size).to eq(1)

    keep_running!(now + 6.hours + 1.minute, runs: { "careers_retention_purge" => nil })
    expect(run_at(now + 6.hours + 1.minute)[:emailed]).to eq([ "stale:careers_retention_purge" ])
    expect(sent.size).to eq(2)
  end

  it "keeps a task's last run after Solid Queue clears its record, and counts a never-seen task from first sight" do
    schedule_all!(runs: { "consumer_auth_retention" => now - 20.hours })
    run_at(now)
    expect(DebounceToken.read("job_health:last_run:consumer_auth_retention")).to eq((now - 20.hours).iso8601)

    # Solid Queue's own record is gone a day later; the check still knows the last run.
    SolidQueue::RecurringExecution.where(task_key: "consumer_auth_retention").delete_all
    keep_running!(now + 27.hours, runs: { "consumer_auth_retention" => nil })
    expect(run_at(now + 27.hours)[:problems]).to be_empty
    keep_running!(now + 29.hours, runs: { "consumer_auth_retention" => nil })
    expect(run_at(now + 29.hours)[:problems].map(&:key)).to eq([ "stale:consumer_auth_retention" ])

    # A task the check has never seen run starts counting when it first sees it.
    SolidQueue::RecurringTask.create!(key: "hafapass_poll", class_name: "HafapassPollJob", schedule: "every 15 minutes", static: true)
    expect(run_at(now + 29.hours)[:problems].map(&:key)).not_to include("stale:hafapass_poll")
    keep_running!(now + 29.hours + 31.minutes)
    expect(run_at(now + 29.hours + 31.minutes)[:problems].map(&:key)).to include("stale:hafapass_poll")
  end

  it "gives an every-minute task at least 10 minutes" do
    schedule_all!(runs: { "email_campaign_due" => now - 9.minutes })
    expect(run_at(now)[:problems]).to be_empty
    keep_running!(now + 2.minutes, runs: { "email_campaign_due" => nil })
    expect(run_at(now + 2.minutes)[:problems].map(&:key)).to eq([ "stale:email_campaign_due" ])
  end

  it "emails failed jobs per class by exception class only, never the message or arguments" do
    schedule_all!
    failed!("RewardQrPrintPurgeJob", "Aws::S3::Errors::AccessDenied", "denied for owner@example.test")
    failed!("RewardQrPrintPurgeJob", "Aws::S3::Errors::AccessDenied", "denied again")
    failed!("StaffAlertJob", "Net::ReadTimeout", "timeout sending to +16710000100")

    outcome = run_at(now)
    expect(outcome[:emailed]).to contain_exactly("failed:RewardQrPrintPurgeJob", "failed:StaffAlertJob")
    text = sent.first[:text]
    expect(text).to include("RewardQrPrintPurgeJob failed 2 times", "Aws::S3::Errors::AccessDenied",
                            "the only copy of their codes", "StaffAlertJob failed 1 time", "Net::ReadTimeout")
    expect(text).not_to include("owner@example.test", "+16710000100", "denied")
    expect(sent.first[:subject]).to eq("Ambros API (production): 2 background job problems")

    # A new problem two hours later is emailed on its own; the old ones are listed as still open.
    failed!("NotifyInterestSweepJob", "RuntimeError", "boom")
    keep_running!(now + 2.hours)
    run_at(now + 2.hours)
    expect(sent.size).to eq(2)
    expect(sent.last[:text]).to include("found a problem:\n\n- NotifyInterestSweepJob failed 1 time",
                                        "Still open, already emailed in the last 6 hours:", "- RewardQrPrintPurgeJob failed 2 times")
  end

  it "names required purges that aren't scheduled at all, per mode" do
    expect(run_at(now)[:problems].map(&:key)).to contain_exactly(
      "missing:careers_retention_purge", "missing:consumer_auth_retention", "missing:reward_qr_print_purge",
      "missing:reward_redemption_expiry", "missing:email_campaign_due"
    )
    preview = { "PLATFORM_MODE" => "preview", "EMAIL_DELIVERY_MODE" => "sandbox", "EMAIL_SANDBOX_TO" => "sandbox@shimizu-technology.com" }
    expect(run_at(now, env: preview)[:problems].map(&:key)).to include("missing:preview_pii_purge")
  end

  it "sends the test site's alert to the sandbox inbox without OPS_ALERT_EMAIL" do
    preview = { "PLATFORM_MODE" => "preview", "EMAIL_DELIVERY_MODE" => "sandbox", "EMAIL_SANDBOX_TO" => "sandbox@shimizu-technology.com" }
    schedule_all!
    failed!("StaffAlertJob", "Net::ReadTimeout", "x")
    run_at(now, env: preview)
    expect(sent.first[:to]).to eq([ "sandbox@shimizu-technology.com" ])
    expect(sent.first[:subject]).to start_with("[Test site] Ambros API (preview)")
  end

  it "doesn't mark a problem as emailed when the email wasn't sent, so the next run tries again" do
    schedule_all!
    failed!("StaffAlertJob", "Net::ReadTimeout", "x")
    StaffAlertEmail.custom_sender = ->(envelope) { sent << envelope; { status: "rejected_http_503" } }
    expect(run_at(now)[:emailed]).to be_empty

    StaffAlertEmail.custom_sender = ->(envelope) { sent << envelope; { status: "delivered" } }
    keep_running!(now + 15.minutes)
    expect(run_at(now + 15.minutes)[:emailed]).to eq([ "failed:StaffAlertJob" ])

    # No OPS_ALERT_EMAIL in production: nothing can be sent, and nothing is marked.
    failed!("NotifyInterestSweepJob", "RuntimeError", "x")
    keep_running!(now + 30.minutes)
    outcome = run_at(now + 30.minutes, env: live.except("OPS_ALERT_EMAIL"))
    expect(outcome[:result].error_code).to eq("no_recipient")
    expect(outcome[:emailed]).to be_empty
  end

  it "emails a failure again at once after it recovered, instead of waiting out the 6 hours" do
    schedule_all!
    failed!("StaffAlertJob", "Net::ReadTimeout", "x")
    expect(run_at(now)[:emailed]).to eq([ "failed:StaffAlertJob" ])

    SolidQueue::FailedExecution.delete_all
    keep_running!(now + 30.minutes)
    run_at(now + 30.minutes)
    expect(DebounceToken.read("job_health:alerted:failed:StaffAlertJob")).to be_nil

    failed!("StaffAlertJob", "Net::ReadTimeout", "x")
    keep_running!(now + 1.hour)
    expect(run_at(now + 1.hour)[:emailed]).to eq([ "failed:StaffAlertJob" ])
    expect(sent.size).to eq(2)
  end

  it "refuses personal mail domains in OPS_ALERT_EMAIL, like every staff alert" do
    schedule_all!
    failed!("StaffAlertJob", "Net::ReadTimeout", "x")
    run_at(now, env: live.merge("OPS_ALERT_EMAIL" => "someone@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}, OPS@example.test"))
    expect(sent.last[:to]).to eq([ "ops@example.test" ])

    DebounceToken.where("key LIKE 'job_health:alerted:%'").delete_all
    keep_running!(now + 15.minutes)
    outcome = run_at(now + 15.minutes, env: live.merge("OPS_ALERT_EMAIL" => "someone@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}"))
    expect(outcome[:result].error_code).to eq("no_recipient")
  end

  describe "surfacing its own failures (Sentry and /up/deep)" do
    it "marks a clean run for /up/deep, and doesn't when the alert can't be sent" do
      schedule_all!
      run_at(now)
      expect(DebounceToken.read(described_class::LAST_OK_KEY)).to eq(now.iso8601)
      expect(described_class.healthy?(now: now + 44.minutes)).to be(true)
      expect(described_class.healthy?(now: now + 46.minutes)).to be(false)

      failed!("StaffAlertJob", "Net::ReadTimeout", "x")
      keep_running!(now + 15.minutes)
      run_at(now + 15.minutes, env: live.except("OPS_ALERT_EMAIL"))
      expect(DebounceToken.read(described_class::LAST_OK_KEY)).to eq(now.iso8601)
    end

    it "sends an unsent alert to Sentry when it's on" do
      schedule_all!
      failed!("StaffAlertJob", "Net::ReadTimeout", "x")
      allow(Sentry).to receive(:initialized?).and_return(true)
      allow(Sentry).to receive(:capture_message)
      run_at(now, env: live.except("OPS_ALERT_EMAIL"))
      expect(Sentry).to have_received(:capture_message)
        .with("[JobHealthCheck] alert not sent: no_recipient (failed:StaffAlertJob)", level: :error)
    end

    it "with no marker yet, is healthy only while its own task was scheduled in the last 45 minutes" do
      DebounceToken.where(key: described_class::LAST_OK_KEY).delete_all
      expect(described_class.healthy?(now: now)).to be(false)
      SolidQueue::RecurringTask.create!(key: "job_health_check", class_name: "JobHealthCheckJob",
                                        schedule: "every 15 minutes", static: true, created_at: now - 10.minutes)
      expect(described_class.healthy?(now: now)).to be(true)
      expect(described_class.healthy?(now: now + 36.minutes)).to be(false)
    end

    it "reports a crash of the check to Sentry and still fails the job" do
      allow(described_class).to receive(:run).and_raise(ActiveRecord::StatementInvalid, "boom")
      allow(Sentry).to receive(:initialized?).and_return(true)
      allow(Sentry).to receive(:capture_exception)
      expect { JobHealthCheckJob.new.perform }.to raise_error(ActiveRecord::StatementInvalid)
      expect(Sentry).to have_received(:capture_exception).with(an_instance_of(ActiveRecord::StatementInvalid))
    end
  end

  it "runs from the recurring schedule every 15 minutes in every mode" do
    schedule = YAML.safe_load(ERB.new(Rails.root.join("config/recurring.yml").read).result, aliases: true)
    expect(schedule.dig("production", "job_health_check")).to include("class" => "JobHealthCheckJob", "schedule" => "every 15 minutes")

    allow(JobHealthCheck).to receive(:run).and_return(problems: [], emailed: [], result: nil)
    JobHealthCheckJob.perform_now
    expect(JobHealthCheck).to have_received(:run)
  end
end
