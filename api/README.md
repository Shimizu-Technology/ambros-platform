# Ambros Platform API (`api/`)

Rails 8.1 JSON API backed by PostgreSQL 16.

## Local Setup

1. Ensure PostgreSQL 16 is running locally.
2. Prepare the dedicated local databases (`ambros_platform_development` and `ambros_platform_test`):
   ```bash
   bundle install
   bundle exec rails db:prepare
   bundle exec rails db:seed
   ```
3. Run tests and linting:
   ```bash
   bundle exec rspec
   bundle exec rubocop
   ```

## Background Jobs (Solid Queue)

Active Job uses Solid Queue in development and production (specs use the `:test` adapter). Its `solid_queue_*` tables live in the main Postgres database, and it runs inside the Puma web process (`plugin :solid_queue` with `solid_queue_mode :async` in `config/puma.rb`), so there is no separate worker or cron service. `SOLID_QUEUE_IN_PUMA=false` boots Puma without it.

- **Durable.** Enqueued and scheduled jobs are rows in `solid_queue_jobs`, so a restart or deploy no longer drops them. The new process picks them up.
- **Recurring jobs.** `config/recurring.yml` runs through Solid Queue's scheduler. Preview and production both boot with `RAILS_ENV=production`, so both use its `production:` section, told apart by `PLATFORM_MODE`. Schedules are in UTC (`config.time_zone`): 3am UTC is 1pm in Guam.
  - `careers_retention_purge` (daily, 3am UTC) deletes applications past `retain_until`, skipping legal holds, in both modes.
  - `preview_pii_purge` (daily, 4am UTC) purges preview PII older than 14 days. It refuses and raises unless `PLATFORM_MODE=preview` and the database marker says `preview`, so on a production service each daily run fails on purpose and is kept as a Solid Queue failed execution. Nothing is deleted.
  - `clear_solid_queue_finished_jobs` (hourly) deletes finished-job rows older than a day.
- **One web instance.** Everything above assumes the single Render web instance in `render.yaml`. A second instance would run a second scheduler, which is safe: `solid_queue_recurring_executions` has a unique `(task_key, run_at)` index, so each scheduled run is enqueued once, and both purge jobs are idempotent (they delete by cutoff with `FOR UPDATE SKIP LOCKED`, so a repeat or overlapping run finds nothing left to delete and records a zero-count audit entry). The debounced Netlify rebuild token lives in each instance's `Rails.cache`, so with more instances an edit could trigger one extra build; revisit that before scaling out.
- **Debounced Netlify rebuild.** CMS edits schedule `NetlifyRebuildHookJob` 60 seconds out. The job runs on the same instance, reads the same `Rails.cache` token and fires only for the latest edit. Rake tasks still call `NetlifyRebuildHookService.execute_now` synchronously.
- **Neon pooler.** Solid Queue needs no session-level features (it claims jobs with `FOR UPDATE SKIP LOCKED` inside transactions), so it runs on the pooled `DATABASE_URL`. In production `config/database.yml` turns off prepared statements and the migration advisory lock, the two features the PgBouncer transaction pooler can't carry safely. Set `DATABASE_PREPARED_STATEMENTS=true` / `DATABASE_ADVISORY_LOCKS=true` only with a direct (non-pooler) URL. If prepared statements are on and a job fails once with `ActiveRecord::PreparedStatementCacheExpired` right after a migration, retry it (`SolidQueue::Job.failed.where(class_name: "CareersRetentionPurgeJob").find_each(&:retry)`) or run the same work by hand (`bin/rails careers:purge_expired`, `bin/rails preview:purge_pii`).
- **Checking it ran.** The boot log shows `SolidQueue-… Started Supervisor` (and `Started Scheduler`), and each run logs `Performed CareersRetentionPurgeJob (Job ID: …) from SolidQueue(default)`. In a console: `SolidQueue::RecurringExecution.where(task_key: "careers_retention_purge").maximum(:run_at)` (kept for a day), the `careers.retention_purge` and `preview.pii_purged` rows in `audit_logs` (kept for good), and `SolidQueue::FailedExecution.count`.

## Fail-Closed Environment Boot Guard

In production/preview (`RAILS_ENV=production` or `PLATFORM_MODE_ENFORCE=true`), startup aborts unless:

- `PLATFORM_MODE` is explicitly `preview` or `production`.
- `OTP_DELIVERY_MODE` and `EMAIL_DELIVERY_MODE` match the active mode (`sandbox`/`sandbox` with a work-domain `EMAIL_SANDBOX_TO` in preview; `sms`/`live` in production).
- The singleton PostgreSQL row in `platform_runtime_markers` matches `PLATFORM_MODE`.

Render runs `bundle exec rails db:migrate platform:init_marker` as `preDeployCommand` (see `../render.yaml`) so the database marker is initialized idempotently before Puma boots. `PlatformRuntimeMarker.ensure!` refuses to overwrite an existing different environment marker.
