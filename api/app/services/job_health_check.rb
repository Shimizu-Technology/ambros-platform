# The background-job check (D-26), run every 15 minutes by JobHealthCheckJob (config/recurring.yml).
# It emails Shimizu Technology when:
#
# - a job has failed: Solid Queue keeps a failed_executions row until someone retries or discards
#   it (one problem per job class);
# - a recurring task hasn't run in twice its interval (at least STALE_FLOOR), counted from the
#   last run this check saw or, for a task it has never seen run, from when it first saw the task;
# - a task in DUTIES that must be scheduled in this mode isn't (missing from recurring.yml).
#
# Solid Queue deletes a finished job's run record after a day (clear_solid_queue_finished_jobs), so
# the last run of each task is also kept here, in debounce_tokens ("job_health:last_run:<task>"),
# which is how a daily task can be checked against 2 days.
#
# Each problem is emailed at most once per ALERT_EVERY while it lasts ("job_health:alerted:<problem>"
# in debounce_tokens), and only marked once the email service accepted the email, so a failed send
# is tried again on the next run; a problem that recovers forgets its email, so a new failure is
# emailed at once. A send that fails is logged and reported to Sentry (when it's on), and GET
# /up/deep fails once no run has finished cleanly in HEALTHY_WITHIN. The email goes to
# OPS_ALERT_EMAIL (comma-separated work addresses; personal domains are refused) through the
# staff-alert sender (StaffAlertEmail.deliver_content); on the test site it goes to the sandbox
# inbox like every other email. Job errors are named by exception class only: their messages and
# arguments can hold personal data.
#
# This can't see the queue itself stopping (it runs on that queue): GET /up/deep, polled hourly by
# the uptime monitor, covers that (api/README.md).
class JobHealthCheck
  ALERT_EVERY = 6.hours
  STALE_FLOOR = 10.minutes
  RECIPIENTS_ENV = "OPS_ALERT_EMAIL".freeze
  KEY_PREFIX = "job_health".freeze
  TASK_KEY = "job_health_check".freeze
  # Set when a run finishes with nothing left unsent. GET /up/deep fails once it's older than
  # HEALTHY_WITHIN (three runs), so a check that keeps failing, or an alert that can't be sent,
  # reaches the uptime monitor.
  LAST_OK_KEY = "#{KEY_PREFIX}:last_ok".freeze
  HEALTHY_WITHIN = 45.minutes

  # Recurring tasks whose silence matters most, named in the email with what they do (the purges
  # the law or our privacy promise requires say so). modes: where the task must be scheduled at all;
  # a missing one is a problem.
  DUTIES = {
    "careers_retention_purge" => {
      words: "Legally required purge: deletes job applications at the end of their retention period " \
             "(12 months, 29 CFR 1602.14), except legal holds.",
      modes: %w[preview production]
    },
    "preview_pii_purge" => {
      words: "Required purge on the test site: deletes test-site personal data after 14 days.",
      modes: %w[preview]
    },
    "consumer_auth_retention" => {
      words: "Privacy purge: deletes ended Rewards sign-in sessions, old sign-in codes and phone guards after 7 days.",
      modes: %w[preview production]
    },
    "reward_qr_print_purge" => {
      words: "Deletes printed QR card files, the only copy of their codes, after download or 24 hours.",
      modes: %w[preview production]
    },
    "reward_redemption_expiry" => {
      words: "Expires uncollected Rewards pickups and refunds the members' points.",
      modes: %w[preview production]
    },
    "email_campaign_due" => {
      words: "Starts scheduled member email campaigns.",
      modes: %w[preview production]
    }
  }.freeze

  Problem = Data.define(:key, :line)

  def self.run(now: Time.current, env: ENV) = new(now: now, env: env).run

  # For GET /up/deep. Without a marker yet (a new database), a job_health_check task scheduled
  # less than HEALTHY_WITHIN ago counts as healthy; one never scheduled doesn't.
  def self.healthy?(now: Time.current)
    last_ok = DebounceToken.read(LAST_OK_KEY)
    return Time.iso8601(last_ok) > now - HEALTHY_WITHIN if last_ok.present?

    scheduled_at = SolidQueue::RecurringTask.where(key: TASK_KEY).pick(:created_at)
    scheduled_at.present? && scheduled_at > now - HEALTHY_WITHIN
  end

  def initialize(now: Time.current, env: ENV)
    @now = now
    @env = env
  end

  # Returns { problems: [Problem], emailed: [keys], result: StaffAlertEmail::Result or nil }.
  def run
    found = problems
    forget_recovered(found)
    due = found.reject { |problem| alerted_recently?(problem.key) }
    return finish(found, [], nil) if due.empty?

    result = send_alert(due, found - due)
    if result.delivered?
      due.each { |problem| DebounceToken.write!(alert_key(problem.key), @now.utc.iso8601) }
    else
      report_unsent(result, due)
    end
    finish(found, result.delivered? ? due.map(&:key) : [], result)
  end

  def problems
    tasks = SolidQueue::RecurringTask.static.to_a
    missing_problems(tasks) + stale_problems(tasks) + failed_problems(tasks)
  end

  private

  def mode = PlatformMode.current(env: @env)

  def finish(found, emailed, result)
    DebounceToken.write!(LAST_OK_KEY, @now.utc.iso8601) if result.nil? || result.delivered?
    { problems: found, emailed: emailed, result: result }
  end

  # A problem that's gone (retried, discarded, or the task ran again) forgets its last email, so
  # the next time it happens it's emailed at once rather than up to 6 hours later.
  def forget_recovered(found)
    open_keys = found.map { |problem| alert_key(problem.key) }
    DebounceToken.where("key LIKE ?", "#{KEY_PREFIX}:alerted:%").where.not(key: open_keys).delete_all
  end

  # Logged, and sent to Sentry when it's on. The last_ok marker isn't moved, so /up/deep fails after
  # HEALTHY_WITHIN if this keeps happening.
  def report_unsent(result, due)
    message = "[JobHealthCheck] alert not sent: #{result.error_code} (#{due.map(&:key).join(', ')})"
    Rails.logger.error(message)
    Sentry.capture_message(message, level: :error) if Sentry.initialized?
  end

  def missing_problems(tasks)
    present = tasks.map(&:key)
    DUTIES.filter_map do |key, duty|
      next if present.include?(key) || duty[:modes].exclude?(mode)

      Problem.new(key: "missing:#{key}", line: "#{key} isn't scheduled at all (config/recurring.yml). #{duty[:words]}")
    end
  end

  def stale_problems(tasks)
    last_runs = SolidQueue::RecurringExecution.where(task_key: tasks.map(&:key)).group(:task_key).maximum(:run_at)
    tasks.filter_map do |task|
      interval = interval_of(task)
      next if interval.nil?

      last_run = remember_last_run(task.key, last_runs[task.key])
      allowed = [ interval * 2, STALE_FLOOR ].max
      next if last_run >= @now - allowed

      line = "#{task.key} hasn't run since #{stamp(last_run)} (it runs every #{duration(interval)}; " \
             "this alerts after #{duration(allowed)})."
      Problem.new(key: "stale:#{task.key}", line: [ line, DUTIES.dig(task.key, :words) ].compact.join(" "))
    end
  end

  def failed_problems(tasks)
    task_by_class = tasks.select(&:class_name).index_by(&:class_name)
    rows = SolidQueue::FailedExecution.joins(:job).group("solid_queue_jobs.class_name")
                                      .pluck("solid_queue_jobs.class_name", Arel.sql("COUNT(*)"),
                                             Arel.sql("MAX(solid_queue_failed_executions.created_at)"))
    rows.sort.map do |class_name, count, latest|
      errors = SolidQueue::FailedExecution.joins(:job).where(solid_queue_jobs: { class_name: class_name })
                                          .order(created_at: :desc).limit(20).map(&:exception_class).compact.uniq
      task = task_by_class[class_name]
      line = "#{class_name} failed #{count} #{count == 1 ? 'time' : 'times'} (latest #{stamp(latest)}" \
             "#{errors.any? ? ", #{errors.join(', ')}" : ''}) and won't run again until it's retried or discarded."
      Problem.new(key: "failed:#{class_name}", line: [ line, task && DUTIES.dig(task.key, :words) ].compact.join(" "))
    end
  end

  # The time between two runs, from the task's schedule; nil when it can't be worked out.
  def interval_of(task)
    first = task.next_time_after(@now)
    task.next_time_after(first) - first
  rescue StandardError
    nil
  end

  # The latest run seen (now or on an earlier check), stored so it outlives Solid Queue's own
  # one-day record. A task never seen run counts from the first time this check saw it.
  def remember_last_run(task_key, observed)
    key = "#{KEY_PREFIX}:last_run:#{task_key}"
    remembered = parse_time(DebounceToken.read(key))
    latest = [ observed, remembered ].compact.max || @now
    DebounceToken.write!(key, latest.utc.iso8601) unless latest == remembered
    latest
  end

  def alerted_recently?(problem_key)
    last = parse_time(DebounceToken.read(alert_key(problem_key)))
    last.present? && last > @now - ALERT_EVERY
  end

  def alert_key(problem_key) = "#{KEY_PREFIX}:alerted:#{problem_key}"

  def send_alert(due, still_open)
    lines = [
      "The #{mode} API's background job check found #{due.size == 1 ? 'a problem' : "#{due.size} problems"}:",
      "",
      *due.map { |problem| "- #{problem.line}" }
    ]
    if still_open.any?
      lines += [ "", "Still open, already emailed in the last #{duration(ALERT_EVERY)}:",
                 *still_open.map { |problem| "- #{problem.line}" } ]
    end
    lines += [
      "",
      "Each problem is emailed at most once every #{duration(ALERT_EVERY)} while it lasts.",
      "How to look into it: api/README.md, \"Job health alerts\"."
    ]
    subject = "Ambros API (#{mode}): #{due.size == 1 ? 'a background job problem' : "#{due.size} background job problems"}"
    StaffAlertEmail.deliver_content({ subject: subject, text: lines.join("\n") }, recipients, env: @env, member: false)
  end

  # Work addresses only, like every staff alert: a personal mail domain (gmail.com and the like,
  # NotificationRecipient.personal_domain?) is refused and logged.
  def recipients
    addresses = @env[RECIPIENTS_ENV].to_s.split(",").map { |a| a.strip.downcase }.reject(&:empty?)
    personal, work = addresses.partition { |a| NotificationRecipient.personal_domain?(a) }
    Rails.logger.warn("[JobHealthCheck] #{RECIPIENTS_ENV}: #{personal.size} personal address(es) refused") if personal.any?
    work
  end

  def parse_time(value)
    Time.iso8601(value) if value.present?
  rescue ArgumentError
    nil
  end

  def stamp(time) = time.utc.strftime("%Y-%m-%d %H:%M UTC")

  def duration(seconds)
    seconds = seconds.to_i
    if (seconds % 1.day).zero? then pluralize(seconds / 1.day, "day")
    elsif (seconds % 1.hour).zero? then pluralize(seconds / 1.hour, "hour")
    else pluralize((seconds / 60.0).ceil, "minute")
    end
  end

  def pluralize(count, word) = "#{count} #{count == 1 ? word : word.pluralize}"
end
