# Ambros Platform API (`api/`)

Rails 8.1 JSON API backed by PostgreSQL 16.

## Local Setup

1. Ensure PostgreSQL 16 is running locally.
2. Prepare the dedicated local databases (`ambros_platform_development` and `ambros_platform_test`):
   ```bash
   bundle install
   bundle exec rails db:prepare
   bundle exec rails db:seed
   RAILS_ENV=test bundle exec rails db:seed
   ```
   The development `db:prepare` also creates and loads the test database but doesn't seed it, so the last line does. Specs that read seeded rows (the four islands, `guam-hq` and others) fail with "needs the seeded …: run RAILS_ENV=test bin/rails db:seed" on an unseeded test database instead of skipping. CI builds a fresh test database with `RAILS_ENV=test bin/rails db:prepare`, which seeds it.
3. Run tests and linting:
   ```bash
   bundle exec rspec
   bundle exec rubocop
   ```

## Background Jobs (Solid Queue)

Active Job uses Solid Queue in development and production (specs use the `:test` adapter). Its `solid_queue_*` tables live in the main Postgres database, and it runs inside the Puma web process (`plugin :solid_queue` with `solid_queue_mode :async` in `config/puma.rb`), so there is no separate worker or cron service. `SOLID_QUEUE_IN_PUMA=false` boots Puma without it.

- **Durable.** Enqueued and scheduled jobs are rows in `solid_queue_jobs`, so a restart or deploy no longer drops them. The new process picks them up. On shutdown a worker waits up to `SOLID_QUEUE_SHUTDOWN_TIMEOUT` seconds (default 20, within Render's 30-second SIGTERM window) for running jobs to finish; jobs still running after that go back to the queue and run again.
- **Polling.** The worker polls for ready jobs every second; the dispatcher moves due scheduled jobs every 5 seconds. `JOB_THREADS` (default 2) sets the general worker's threads, and the connection pool adds `SOLID_QUEUE_DB_CONNECTIONS` (default `JOB_THREADS + 9`) to `RAILS_MAX_THREADS`.
- **Photo queue.** `MediaProcessingJob` runs on the `media` queue, whose worker has exactly one thread, so the 512 MB instance never decodes two large photos at once. The general worker lists its queues (`default`, `solid_queue_recurring`) instead of `*`, because `*` would also take photo jobs; a new job must use one of the listed queues (`spec/config/solid_queue_queues_spec.rb` fails otherwise).
- **Neon auto-suspend.** Because Solid Queue polls Postgres, the Neon compute stays awake whenever the API is running and no longer auto-suspends when idle. On Neon plans that bill compute hours that is a cost. Slower polling doesn't change it (anything more frequent than the suspend timeout keeps the compute awake); only `SOLID_QUEUE_IN_PUMA=false` lets it sleep, and then no jobs run.
- **Recurring jobs.** `config/recurring.yml` runs through Solid Queue's scheduler. Preview and production both boot with `RAILS_ENV=production`, so both use its `production:` section, told apart by `PLATFORM_MODE`. Schedules are in UTC (`config.time_zone`): 3am UTC is 1pm in Guam.
  - `careers_retention_purge` (daily, 3am UTC) deletes applications past `retain_until`, skipping legal holds, in both modes.
  - `preview_pii_purge` (daily, 4am UTC) purges preview PII older than 14 days. ERB in `recurring.yml` schedules it only when `PLATFORM_MODE=preview`, so a production service never enqueues it. If it is enqueued there anyway (by hand), the job still refuses and raises unless `PLATFORM_MODE=preview` and the database marker says `preview`, and deletes nothing.
  - `clear_solid_queue_finished_jobs` (hourly) deletes finished-job rows older than a day.
  - `consumer_auth_retention` (daily, 5am UTC, every mode) prunes dead Rewards sessions, old OTP challenges and idle per-number guards (see the Lane 2 section below).
- **One web instance.** Everything above assumes the single Render web instance in `render.yaml`. A second instance would run a second scheduler, which is safe: `solid_queue_recurring_executions` has a unique `(task_key, run_at)` index, so each scheduled run is enqueued once, and both purge jobs are idempotent (they delete by cutoff with `FOR UPDATE SKIP LOCKED`, so a repeat or overlapping run finds nothing left to delete and records a zero-count audit entry). The debounced Netlify rebuild token is shared in Postgres, so extra instances don't change the one-build-per-burst behaviour.
- **Ambros rebuilds.** A blank `NETLIFY_AMBROS_BUILD_HOOK_URL` disables the hook, including during preview refreshes. Only the text and company cards in `apps/ambros/src/lib/prerenderData.ts` and the selected hero photo in `heroPrerender.ts` trigger builds. Keep `TriggersNetlifyRebuild::PRERENDERED_SETTINGS` in sync with those inputs. Other content loads live. Brand, branch, event and job slugs in `sitemap.xml` refresh on the next build.
- **Timing and budget.** One Solid Queue job waits until 15 minutes after the last relevant save. Seed loads and promotion imports can post immediately for their own changes. Both paths lock the same `debounce_tokens` row to claim the edit and reserve a slot before sending HTTP. `NETLIFY_AMBROS_DAILY_CAP` defaults to 2 attempts per Pacific/Guam calendar day, including timeouts. Zero blocks all attempts. After the cap is reached, edits share one catch-up at 00:15 Guam time, charged to the new day. A later edit can move that deadline forward. Only a non-2xx response or a known connection failure before sending allows an import retry.
- **Neon pooler.** Solid Queue needs no session-level features (it claims jobs with `FOR UPDATE SKIP LOCKED` inside transactions), so it runs on the pooled `DATABASE_URL`. In production `config/database.yml` turns off prepared statements and the migration advisory lock, the two features the PgBouncer transaction pooler can't carry safely. (Consumer auth's `ConsumerAuthLock` uses `pg_advisory_xact_lock`, which is transaction-scoped and released at commit, so it is safe through the pooler.) Set `DATABASE_PREPARED_STATEMENTS=true` / `DATABASE_ADVISORY_LOCKS=true` only with a direct (non-pooler) URL. If prepared statements are on and a job fails once with `ActiveRecord::PreparedStatementCacheExpired` right after a migration, retry it (`SolidQueue::Job.failed.where(class_name: "CareersRetentionPurgeJob").find_each(&:retry)`) or run the same work by hand (`bin/rails careers:purge_expired`, `bin/rails preview:purge_pii`).
- **Checking it ran.** The boot log shows `SolidQueue-… Started Supervisor(async)` (and `Started Scheduler`), and each run logs `Performed CareersRetentionPurgeJob (Job ID: …) from SolidQueue(default)`. In a console: `SolidQueue::RecurringExecution.where(task_key: "careers_retention_purge").maximum(:run_at)` (kept for a day), the `careers.retention_purge` and `preview.pii_purged` rows in `audit_logs` (kept for good), and `SolidQueue::FailedExecution.count`.
- **Job health alerts.** `job_health_check` (every 15 minutes) emails when a job has failed, when a recurring task hasn't run in twice its interval (at least 10 minutes), or when a required purge isn't scheduled. See [Job health alerts](#job-health-alerts-d-26).

## Monitoring

Four pieces, each off or harmless until its account and env var exist. Shimizu Technology creates the accounts.

### Error tracking (Sentry, D-24)

- **API:** set `SENTRY_DSN` on the Render service (`render.yaml`, `sync: false`). Unset, `config/initializers/sentry.rb` never starts Sentry. `SENTRY_ENVIRONMENT` defaults to `PLATFORM_MODE`, `SENTRY_RELEASE` to Render's `RENDER_GIT_COMMIT`.
- **Web apps:** set `VITE_SENTRY_DSN` in each Netlify site's UI (Ambros, Current Guam, admin) and redeploy. Unset, the build has no Sentry code and no Sentry origin in its CSP; set, the SDK loads after the app starts and the build adds the DSN's ingest origin to `connect-src` (`pnpm check:current-csp`, `check:ambros-csp` and `check:admin-csp` check both cases).
- **Personal data.** Sentry's own collection is off (`send_default_pii` false on the API; `dataCollection` off on the web): no request bodies, cookies, user, query strings, job arguments or SQL values. On top of that, every event and breadcrumb is scrubbed before it's sent: any key in `filter_parameters`, plus emails, phone numbers, member codes (`CGR-…`), pickup codes (`CG-…`), QR codes (the `/s/{code}` path and `#code=` fragments), bearer tokens, JWTs and other long tokens in messages, URLs and breadcrumbs, plus `q=` and `member=` search values, URL-encoded addresses and numbers, and signed unsubscribe and email-confirmation links. The web apps record no click or typing (DOM) breadcrumbs, which would carry names from `aria-label` and `title`. The rules are `app/services/error_tracking_scrubber.rb` (API) and `packages/error-tracking/src/scrub.ts` (web); both test suites run the same vectors (`packages/error-tracking/scrub-vectors.json`), so change both rule lists and add a vector together.
- **Setup:** one Sentry organization on the free plan, one project per app (`ambros-api`, `ambros-web`, `current-web`, `admin-web`), each project's DSN in the env var above. In each project's Security & Privacy settings, also keep "Data Scrubber" and "Use Default Scrubbers" on and turn on "Prevent Storing of IP Addresses", as a second net behind the code's own scrubbing.

### Uptime monitor (D-25)

Two kinds of check, because anything that polls the database often keeps the Neon compute awake and costs money (`starter-app/PRODUCTION_RUNTIME_AND_COST_GUIDE.md` §3):

- **`GET /up`**, Rails' boot-only health check, touches no database or other service. Render's own health check polls it (`render.yaml`), and so does the frequent uptime monitor. (`/api/v1/health` is database-free too.)
- **`GET /up/deep`** answers `200 {"status":"ok","checks":{"database":"ok","queue":"ok","job_health":"ok"}}` when the database answers `SELECT 1`, the job queue's worker, dispatcher and scheduler have each sent a heartbeat in the last 5 minutes (`SolidQueue.process_alive_threshold`), and the job health check (below) finished cleanly in the last 45 minutes. Otherwise it answers `503` with `"fail"` on each check that failed; with the database down it doesn't try the others. It returns nothing else: no error text, hosts or counts. It queries the database, so it's polled **at most hourly**, or by hand when something looks wrong. Its own throttle allows 10 requests per hour per IP (`DEEP_HEALTH_RATE_LIMIT_MAX`). Nothing in the app calls it; the job health check reads the database directly.

Set up an external monitor (UptimeRobot or Better Stack Uptime, free plan) alerting Shimizu Technology by email (and SMS or app push if the plan allows):

| Check | URL | Interval | Passes when |
| --- | --- | --- | --- |
| API is up | `https://ambros-api.shimizu-technology.com/up` | 5 minutes (or the plan's shortest) | status 200 |
| Ambros site | `https://ambros.shimizu-technology.com/` | 5 minutes | status 200 |
| Current Guam app | `https://current.shimizu-technology.com/` | 5 minutes | status 200 |
| Staff admin | `https://admin-ambros.shimizu-technology.com/` | 5 minutes | status 200 |
| API database, job queue and job health | `https://ambros-api.shimizu-technology.com/up/deep` | **60 minutes, never shorter** | status 200 (optionally: body contains `"status":"ok"`) |

Alert after 2 failed checks in a row on the 5-minute monitors, so a deploy restart doesn't page anyone, and after the first failure on the hourly one. At the production switch-over, add the production domains the same way. Solid Queue itself polls Postgres, so the database stays awake while the API runs (see Background Jobs); the hourly limit keeps the monitor from adding to that, and keeps it right if the queue ever moves off the database.

### Job health alerts (D-26)

`JobHealthCheckJob` runs `JobHealthCheck` every 15 minutes in every mode and emails a problem list when:

- a job has failed (one problem per job class; the email names the exception class only, never the message or arguments, which can hold personal data);
- a recurring task hasn't run in twice its interval, with a 10-minute minimum (a daily purge after 2 days, an hourly one after 2 hours). Solid Queue forgets a run after a day, so the check keeps each task's last run in `debounce_tokens` (`job_health:last_run:<task>`); a task it has never seen run counts from when it first saw it;
- a required task isn't scheduled at all.

The email names what each task protects. The purges required by law or our privacy promise: `careers_retention_purge` (job applications after their 12-month retention, 29 CFR 1602.14), `consumer_auth_retention` (ended Rewards sessions and codes after 7 days) and, on the test site, `preview_pii_purge` (test-site personal data after 14 days). Also named: `reward_qr_print_purge` (QR card files, the only copy of their codes), `reward_redemption_expiry` (refunds points on uncollected pickups) and `email_campaign_due` (scheduled campaigns).

- **Who gets it:** `OPS_ALERT_EMAIL` (comma-separated work addresses), sent through the staff-alert sender (`StaffAlertEmail.deliver_content`, `RESEND_FROM_EMAIL`). Like every staff alert, a personal mail domain (gmail.com and the like, `NotificationRecipient.personal_domain?`) is refused. The test site sends it to the sandbox inbox (`EMAIL_SANDBOX_TO`) like every other email.
- **How often:** each problem is emailed at most once every 6 hours while it lasts (`job_health:alerted:<problem>` in `debounce_tokens`), and only marked once Resend accepted the email, so a failed send is tried again on the next run. A problem that recovers forgets its email, so if it comes back it's emailed at once. A new problem is emailed on its own, with the older ones listed as "still open".
- **When the check itself fails:** an alert that can't be sent (no work address, Resend refusing) is logged as `[JobHealthCheck] alert not sent: …` and sent to Sentry when `SENTRY_DSN` is set; a crash of the check goes to Sentry and stays a failed job. Either way the `job_health:last_ok` marker stops moving, and `/up/deep` reports `job_health: fail` after 45 minutes, so the hourly monitor pages on its next check.
- **What to do:** for a failed job, look at it in a console (`SolidQueue::FailedExecution.joins(:job).where(solid_queue_jobs: { class_name: "…" }).last.error`), fix the cause, then retry it (`.retry`) or discard it (`.discard`); the alert stops once no failed row is left. For a task that stopped, check the boot log for `Started Scheduler`, and run the job by hand if needed (`bin/rails careers:purge_expired`, `bin/rails preview:purge_pii`, `bin/rails consumer:prune_auth_records`).
- **What it can't see:** the queue itself stopping, because the check runs on that queue. The hourly `/up/deep` monitor covers that (the queue heartbeats, and the 45-minute `job_health` marker).

### Log drain (D-27)

Render keeps the service's logs for a limited time that depends on the plan. To keep 30 days for investigating incidents and abuse, stream them to Better Stack (Logs) or Papertrail:

1. Create a log source in Better Stack ("Render" source type) or a log destination in Papertrail. Either gives a syslog host, a port and (Better Stack) a token.
2. In the Render dashboard: Workspace Settings > Log Streams > Add, with that endpoint and token. It applies to every service in the workspace; leave out any service that shouldn't be sent.
3. Set the retention to 30 days. On both services 30 days is a paid-plan setting, so check the price when signing up; Papertrail's free plan keeps only a short search window.

The logs are already safe to send: `filter_parameters` (`config/initializers/filter_parameter_logging.rb`) replaces personal and secret values in the request log with `[FILTERED]`, the printed-QR `/s/{code}` link answers before the request logger runs, and every line is tagged with its request id (`config.log_tags`), so one request's lines can be pulled together. No code change is needed for the drain.

## Fail-Closed Environment Boot Guard

In production/preview (`RAILS_ENV=production` or `PLATFORM_MODE_ENFORCE=true`), startup aborts unless:

- `PLATFORM_MODE` is explicitly `preview` or `production`.
- `OTP_DELIVERY_MODE` and `EMAIL_DELIVERY_MODE` match the active mode (`sandbox`/`sandbox` with a work-domain `EMAIL_SANDBOX_TO` in preview; `sms`/`live` in production).
- The singleton PostgreSQL row in `platform_runtime_markers` matches `PLATFORM_MODE`.
- `REWARD_QR_HMAC_KEY` is set to a random secret of at least 32 characters (see [rotation steps](#rotate-the-printing-key) before changing it).
- `MARKETING_CONSENT_KEY` is set to a random secret of at least 32 characters, separate from `SECRET_KEY_BASE`. The marketing consent record (`consent_events`, keyed by HMACs of phones and emails) and every unsubscribe link sent are keyed by it; changing it would un-suppress every opted-out contact and break those links, so never rotate it. Development and test fall back to a fixed key.

Render runs `bundle exec rails db:migrate platform:init_marker` as `preDeployCommand` (see `../render.yaml`) so the database marker is initialized idempotently before Puma boots. `PlatformRuntimeMarker.ensure!` refuses to overwrite an existing different environment marker.

Member email (slice N3): `MEMBER_EMAIL_FROM` is the sender on every email to a Rewards member (the "Confirm your email" link, Notify me, the prize drawing win, the pickup receipt), never the staff sender `RESEND_FROM_EMAIL`. Unset, it is `Current Guam <noreply@shimizu-technology.com>`; production gets the real Current Guam address at switch-over. `API_PUBLIC_URL` (the API's own https address) builds the confirm and unsubscribe links in those emails; in production, member link emails fail as "email not set up" without it.

Member email campaigns (slice N4): the Member emails screen (`current.campaigns` view/manage, `current.campaign_approvals`) writes a campaign, picks who gets it (a segment worked out from our own records, or a list imported from CSV that keeps only matched member ids and consent sources), sends a test to the staff member's own address, and needs a second person to approve it before it's sent now or scheduled. `EmailCampaignSendJob` sends in batches through the same Resend wrapper as every member email (sandbox rerouting included), one row per member per campaign, re-checking `MarketingEligibility` and the four-island phone rule at send time; `EmailCampaignDueJob` (every minute) starts scheduled ones. `EMAIL_CAMPAIGN_CAP_DAYS` (default 3) is the frequency cap: a member who got another campaign within that many days is skipped and counted. Each email carries the 21+ line, the company address from the Guam HQ island page, an unsubscribe link and the RFC 8058 List-Unsubscribe headers.

Campaign tracking (slice N4, PR B): in Resend, add a webhook to `https://<API host>/api/v1/webhooks/resend` for `email.delivered`, `email.bounced`, `email.complained`, `email.opened` and `email.clicked`, and put its signing secret (`whsec_...`) in `RESEND_WEBHOOK_SECRET` (Render, `sync: false`). Every message is checked against the Svix signature and refused if it's older than 5 minutes; each message id is applied once. A hard bounce or a spam complaint opts that address out (consent source `bounce` or `complaint`), so it's suppressed for every later send. The campaign report counts sent, delivered, opened, clicked, unsubscribed (through that email's own link), bounced, complained and skipped (by reason). Open and click counts depend on Resend's open and click tracking being on for the sending domain.

## Before a demo

Run `preview:demo_refresh` on the preview API as a Render one-off job (Dashboard > the preview API service > Jobs > Run job), with this start command:

```sh
bin/rails preview:demo_refresh
```

It puts the preview data in demo shape and is safe to run again before every demo. Everything it leaves on the preview is either real or sample data made through the same models and services admin uses, tagged as sample in the data only (`is_sample`, or a row in `sample_records` for the sample member and its QR batch). Public pages carry no sample or demo labels. `sample_data:clear` removes the tagged set at go-live (see below).

Real:

- **Pickup stores**: exactly the 6 stores the public store locator lists (currentguam.com/store-locator): Park’s Market, NCS Market, Maxi Mart, Inarajan Papa Niyoc, Hafa Adai Market and Agat Kimchee Store. A store the locator doesn't list is left out. An address is filled only where the locator names a road (Park’s Market, NCS Market); the rest show their village. The locator lists one dated pickup slot per store, and stores here have weekly schedules (dated store visits come in a later slice), so each store gets that date's weekday and the slot's exact hours as its hours text. Inarajan's 2 to 4 PM matches none of the booking windows (10–12, 1–3, 4–6), so the task never books or moves a pickup there. The stores are made once and then left to staff, and a store staff already made under the same name is used as it is. The sample stores are hidden. Any open pickup at one first moves to a real store open that day in that pickup's window (same code, day and window). A pickup no real store takes stays where it is, with a WARNING line. No pickup is deleted.
- **Contact desks**: every 555 demo number and every "demo number" label goes. Only a desk that held one changes: it loses the demo number and shows its island's main line instead. A desk staff set up is left alone. The Guam HQ main line becomes Ambros's public (671) 477-1826 (ambrosguam.com/contact) when the branch holds none or a placeholder. The log prints each old value, and `RESTORE_DESK_NUMBERS=1` puts them back. A desk's own number and WhatsApp stay empty until the family gives them; the Ambros site shows only the channels a desk has.

Sample (tagged):

- Six events appear on This Week, starting at 7 AM or later in Guam. The schedule skips Jan 1, July 4, Liberation Day (July 21), Nov 11, Dec 8, Dec 24–25, Dec 31, Memorial Day, Labor Day and Thanksgiving. When Christmas or New Year’s Day falls on Sunday, it skips the following Monday too. Morning and later events can share a date to stay within the week. Event URLs use the titles. The refresh renames older slugs in place and uses public venues without naming a local business as host. It counts HåfaPass events waiting for staff review and leaves publication to staff.
- The refresh turns off the sample umbrella giveaway and other running sample promotions. It leaves staff-owned promotions alone. Set `SHOW_SAMPLE_PROMOTION=1` to feature the first-come, first-served umbrella giveaway for one run. Other running samples still turn off when staff own the umbrella.
- The shop gets merchandise only. The refresh hides any older sample drawings and their category.
- In admin, **Sample QR cards** contains 12 single-use cards worth 10 points each. The first run replaces the tagged 25-point batch. Cards remain valid through the last day of February in Guam. Daily runs keep the batch and its claims intact until expiry. For example, a batch issued in December 2026 expires at the end of February 28, 2027. The next refresh in March issues cards valid through February 29, 2028.
- The sample member (`CGR-SAMPLE0001`) finishes each run with 70 points, including after the task books a waiting pickup. The lowest-priced item is a 40-point towel. Scanning one unused card brings the balance to 80, enough for the hat.

**Prepare the cards and sign-in**

1. Set the public origin of the preview API, for example `API_PUBLIC_URL=https://api.example.test`. To override it, set `REWARD_QR_SHORT_LINK_BASE_URL=https://short.example.test`. Use an origin that serves `/s/{code}`. Without either value the refresh skips batch creation. Check that `CURRENT_GUAM_APP_URL` points to the preview member site.
2. Use `OTP_DELIVERY_MODE=sandbox` and reserve an unused fictional phone in `SANDBOX_OTP_ALLOWLIST`. The refresh keeps the tagged member’s phone if still allowed, otherwise it uses the first free reserved number. Without one, it reports sign-in unavailable and skips creating a new member. Keep the number and sign-in code private.
3. Run the refresh with an active Owner and an active eligible brand. In admin, open **QR codes → Sample QR cards**. When the file is ready, choose **Download card file** within 24 hours. Save the PDF privately and print it. The file downloads once. Reuse the saved PDF for reprints and use a fresh card for each scan.
4. Sign in with the reserved phone and the code delivered to the sandbox inbox. Scan a card and redeem the hat in Shop. The next refresh restores the balance without resetting used cards.

Hidden: the sample Ambros community events (the family runs those), the unconfirmed leadership card and the prize drawings. Any announcement saying "Preview site" is ended.

- It refuses unless `PLATFORM_MODE` and the database marker are both `preview`, `development` or `test`.
- It sends nothing: no OTP, receipt, email or staff alert.
- `SKIP_<STEP>=1` skips a step (`ANNOUNCEMENTS`, `AMBROS_EVENTS`, `THIS_WEEK`, `LEADERS`, `SHOP`, `DRAWINGS`, `PROMOTION`, `RENAMES`, `STORES`, `DESKS`, `QR_BATCH`, `MEMBER`).
- The hides can be undone: `HIDE_SAMPLE_AMBROS_EVENTS=0`, `HIDE_UNCONFIRMED_LEADERS=0`, `SHOW_SAMPLE_STORES=1` or `RESTORE_DESK_NUMBERS=1` (a desk or main line staff changed since is left as it is), for example `HIDE_UNCONFIRMED_LEADERS=0 bin/rails preview:demo_refresh`. Each hide writes a system entry to the activity log, and an undo shows again only the rows this task hid. A row that was already off stays off. "Sample Ambros events" means sample events on the Ambros site, including ones shared with Current Guam. Showing the sample stores again leaves moved pickups where they are. One limit: an undo can't tell a later hand-made hide from its own. If staff showed a row this task hid and then hid it again themselves, the undo still shows it.
- The other changes have no undo flag. For each one the log prints what you'd need to put it back by hand in admin:
  - an ended announcement: its title and its old end time in full (Guam time), or that it had no end. One starting at the moment of the run is turned off instead, and a scheduled one is left alone;
  - a moved pickup: its code and its old store;
  - a rename: the old category name, or the item's old title and short name, plus its old description when that changes too. A rename that would break a rule (too long) is skipped and logged;
  - a refreshed This Week event: its old title and venue when they change (its dates are always moved to this week);
  - turned-off sample events and promotions: their titles (turn them back on in admin);
  - a renamed event or promotion slug: its old and new path.
- If the sample member is paused, the member step is skipped: unpause it in admin Members, then run again.
- The points are a staff adjustment recorded under the first active Owner, marked with the request id `preview:demo_refresh` in the activity log. It shows in that member's history.
- Event days count from when it runs, so run it on the morning of the demo. After the pickup is collected at the desk, the next run books a fresh one.

Agents test the preview admin with their own QA staff logins. Rules, the read-only guard (`qa_agents:verify`) and the kill switch are in [docs/runbooks/qa-agent-accounts.md](../docs/runbooks/qa-agent-accounts.md).

## Go-live: clear sample data

At cutover, remove the sample data with `sample_data:clear`. It removes exactly the tagged records (sample events, promotions, shop items, pickup stores, the sample member and the sample QR batch) and what hangs off them: the sample member's points, pickups, drawing entries and wins, Notify me rows, consent rows, sign-in codes, sessions, campaign copies and member-list entries; every pickup, entry and win of a sample item; the codes of a sample QR batch and the points they gave; and Notify me rows on a sample item or promotion. Nothing staff entered without the tag is touched.

```sh
bin/rails sample_data:clear                            # count only, any environment
CONFIRM=clear-sample-data bin/rails sample_data:clear  # delete
```

- It only counts unless `CONFIRM=clear-sample-data` is set, in every environment, so nobody wipes the preview by accident.
- It refuses, changing nothing, in every environment when a member without the sample tag has activity on a tagged record: a claimed card from a sample QR batch, a pickup, drawing entry or win of a sample item, or a Notify me on a sample item or promotion. Clearing those would take a real member's points or pickups and could leave a balance below zero. The log lists each blocker by record id and member id (no phone numbers or names). Settle those in admin first, for example by cancelling the pickup, then run it again.
- On production it also refuses to touch the sample member's own records (points, consent, pickups and the rest): production keeps those append-only. Only tagged content can be cleared there: events, promotions, shop items, stores and unclaimed QR codes.
- It prints counts per table, and each record it keeps and why: a sample store still holding a kept pickup or a staff role, a sample event a HåfaPass decision points at, or a sample QR batch whose card file is still queued or stored (the hourly card-file cleanup deletes it within a day; run again after).
- A waiting pickup it removes gives its item back to stock when the item stays.
- A real clear writes one system entry to the activity log ("removed the sample data") with the counts.
- It is safe to run twice. After it, `preview:demo_refresh` makes the sample data again.

## Current Guam Rewards consumer auth (Lane 2)

Consumer accounts never touch Clerk or `staff_users`. Routes live under `/api/v1/rewards`:

| Route                      | Purpose                                                                       |
| -------------------------- | ----------------------------------------------------------------------------- |
| `POST /signup`             | 21+ check, then a pending account and a signup code (`202`), by phone or email |
| `POST /otp`                | Sign-in code for an existing member by phone or email (same `202` for unknown) |
| `POST /otp/verify`         | Checks the code, activates the account, returns an access token and sets the refresh cookie |
| `POST /token/refresh`      | Rotates the refresh cookie; replaying any superseded token ends the session   |
| `DELETE /session`          | Signs out by the refresh cookie, or by the Bearer access token's session      |
| `GET /me` / `DELETE /me`   | Member profile with `age_verified`; account closure with PII anonymization    |

- **Under-21 signup creates nothing and sends nothing.** `ConsumerSignup` runs `ConsumerAgePolicy` (calendar date in `Pacific/Guam`, Feb 29 birthdays turn 21 on Mar 1 in non-leap years) before Turnstile, before any database query and before any code is generated. The date of birth is checked in memory and discarded: no DOB, birth year or age is stored, logged or returned. Accounts keep only `age_verified_at` and `age_verification_method` (`self_attested_dob`).
- `OTP_DELIVERY_MODE=sandbox` accepts only numbers in `SANDBOX_OTP_ALLOWLIST` (comma-separated E.164). Entries outside the reserved fictional 555-01xx range are ignored, and an empty list accepts nothing. Codes go to the `EMAIL_SANDBOX_TO` inbox and come back inline as `sandbox_otp` outside production only.
- **Email sign-in.** `signup`, `otp` and `otp/verify` take `email` instead of `phone` (`phone` wins when both are sent; a phone join's `email` is only a contact address). An account has a phone, an email, or both. The email is a contact address that several accounts may share, verified or not (consent and unsubscribe are per address). `ConsumerEmailSignIn` decides which account an address signs in to, counting only verified addresses: a verified email-only account's address always (at most one open email-only account per address, a partial unique index on `email_digest`, an HMAC of the canonical address (`ConsumerEmail.canonical`: NFKC, trimmed, lowercased) under a subkey of the permanent `MARKETING_CONSENT_KEY`, so rotating `SECRET_KEY_BASE` never changes it); otherwise the one phone account that verified it (a code or the confirm link). An address verified on two or more phone accounts signs in to none: the request gets the usual `202`, no code, and `ConsumerEmailNoticeJob` emails the address to sign in with the phone instead. An unverified address never signs in to a phone account. An email-only signup that hasn't entered its code is reached only when nothing verified holds the address, so typing someone else's address into Join gains nothing; a pending signup (phone or email) is finished only by the code its own Join submission asked for (`/otp` sends a pending signup nothing, with the usual `202`, and any other code is refused), so nothing someone else typed into Join (an email that could later sign in, the statements, the boxes) can be activated by the real owner signing in; and `ConsumerAuthRetentionJob` removes pending signups untouched for a day with no live code or session. An email-only account can't change or remove its address in the app or turn on texts. A verified address is never marketing consent. Email codes go out through Resend from `MEMBER_EMAIL_FROM` and never appear in a response. While email is sandboxed (`EMAIL_DELIVERY_MODE=sandbox`, preview, dev, test) only addresses in `MEMBER_EMAIL_SIGNIN_ALLOWLIST` (comma-separated) get a code, and an empty list accepts none; with `EMAIL_DELIVERY_MODE=live` in production, any address. Per address (`consumer_email_guards`): the same 3-in-15-minutes and 5-wrong-codes rules as a number, plus 10 codes a day.
- **No enumeration.** `/otp`, `/signup` and a wrong `/otp/verify` answer the same for an unknown, active, paused or still-joining phone or address; only an active account is sent a sign-in code. Only a correct code gets `403 account_suspended`.
- `OTP_DELIVERY_MODE=sms` sends through `ConsumerOtpDelivery.sms_adapter`. No provider is wired yet, so requests fail closed with `503` before anything is written.
- **Staying signed in (B-10).** The refresh token is only ever in an httpOnly cookie on the API host (`RewardsRefreshCookie`): `__Host-cgr_refresh` with `Secure; HttpOnly; SameSite=Lax; Path=/` and no `Domain` (`cgr_refresh` without `Secure` over local http). It is never in a response body or in the app's storage; the 15-minute access token lives in the app's memory. It expires with the session's sliding 30-day refresh window (90 days at most). Each refresh rotates it; a superseded token presented again revokes the whole session. The one exception: the generation just before the current one, superseded within `ConsumerTokens::REUSE_GRACE` (10 s), on a live, unexpired session of an active account, gets a retryable `409 refresh_in_progress` (a second tab refreshing at the same moment). Sign-out revokes the session behind a valid Bearer token whatever cookie comes with it, and the cookie's session too (from the app's origin), then clears the cookie; account closure revokes every session and clears it. CSRF: refresh and cookie sign-out also require the Current app's exact `Origin` (`RewardsAppOrigin`, from `CURRENT_GUAM_APP_URL`), else `403`; a sign-in only sets the cookie from that origin. CORS allows credentials for that one origin on `/api/v1/rewards/*` only, and never for the staff admin's origin. In local development that origin is apps/current's dev server, `http://localhost:5175` (`RewardShortLink::DEVELOPMENT_APP_URL`).
- **The API host must be same-site with the app** for the cookie to be sent (SameSite=Lax, and Safari's ITP blocks third-party cookies). Preview: `ambros-api.shimizu-technology.com` and `current.shimizu-technology.com` share `shimizu-technology.com`. Production must put the Rewards API on a host under the app's registrable domain (for example `rewards-api.currentguam.com` for `currentguam.com`; prod-readiness D-12). On a cross-site host the cookie is never sent and members sign in on every visit.
- Codes are sent by `ConsumerOtpDeliveryJob` (Solid Queue) after the challenge commits, so no request waits on (or holds a lock during) delivery. A failed send, or a job that only runs after the code's 10-minute life, makes that code unusable. Its arguments are the challenge id and an encrypted, expiring seal of the code.
- **Lock order.** Every write path (signup, `/otp`, `/otp/verify`, refresh, sign-out, closure) goes through `ConsumerAuthLock`: a transaction-scoped Postgres advisory lock on an HMAC of the phone (an email sign-in or an email-only account: of the address digest; a closed account: of its id), then the `consumer_accounts` row lock, then child rows.
- Per-IP limits (parsed at boot with `positive_int_env`; blank keeps the default, zero or garbage stops boot): `REWARDS_SIGNUP_RATE_LIMIT` (5), `REWARDS_OTP_RATE_LIMIT` (5), `REWARDS_OTP_VERIFY_RATE_LIMIT` (10), `REWARDS_TOKEN_REFRESH_RATE_LIMIT` (30), and `REWARDS_WRITE_RATE_LIMIT` (30) for every other Rewards write, per `REWARDS_RATE_PERIOD_SECONDS` (600), plus `REWARDS_CODE_SENDS_PER_IP_PER_DAY` (30) codes asked for (signup or `otp`) per IP per day. Rewards routes take no format suffix (`format: false`, so `/signup.json` or `/signup.foo_bar` is a 404), and as a second guard the limits still count any suffixed path and a trailing slash. Rewards paths always count against the baseline, never the public-read budget. Per number (`consumer_phone_guards`, keyed by an HMAC of the number, the same for known and unknown numbers), as sliding windows: 3 code requests in any 15 minutes, and 5 wrong codes within 15 minutes lock the number for 15 minutes.
- Sessions slide by 30 days per refresh but end 90 days after sign-in at the latest.
- `ConsumerAuthRetentionJob` (daily through Solid Queue's `config/recurring.yml`, or `bin/rails consumer:prune_auth_records`) prunes revoked or expired sessions and their refresh tokens, old OTP challenges and idle per-number and per-address guards after 7 days. It is production-safe and uses `SKIP LOCKED`, so it never waits on a consumer-auth lock.
- Token signing and OTP hashing keys are derived from `SECRET_KEY_BASE`, so each environment has its own.

## Current Guam Rewards QR claims

Printed QR cards earn points into an append-only ledger.

| Route                                           | Who                        | Purpose                                                                         |
| ----------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------- |
| `GET /s/{code}`                                 | Anyone (the printed QR)    | `303` to `{CURRENT_GUAM_APP_URL}/scan#code={CODE}`, with no lookup              |
| `POST /api/v1/rewards/claims`                   | Signed-in member (Bearer)  | Claims a code: `200` (also for the same member's retry), `404`, `409` or `410` |
| `GET /api/v1/rewards/me`                        | Signed-in member           | Now also returns `points_balance`                                               |
| `GET/POST /api/v1/admin/reward_qr_batches`      | `super_admin`, `marketing` | Lists batches; creates one and returns its card PDF once                        |
| `POST /api/v1/admin/reward_qr_batches/:id/void` | `super_admin`, `marketing` | Voids the batch's unclaimed cards (`410` afterwards)                            |

- **Tokens.** 28 Crockford base32 characters (140 bits) from `SecureRandom`. Only `HMAC-SHA256(REWARD_QR_HMAC_KEY, token)` is stored (`reward_qr_codes.code_hmac_hash`, which a check constraint limits to 64 hex characters). The raw tokens exist only while `RewardQrBatchCreator` builds the PDF; the admin gets it once in the create response, and no endpoint returns codes again.
- **`/s/{code}`** is a Rack middleware (`lib/middleware/reward_short_link.rb`) placed before Rails' request logger, so the token never reaches the app log. It sends `X-Robots-Tag: noindex, nofollow, noarchive`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store` and `Permissions-Policy: camera=()`, and moves the token into the URL fragment, which browsers never send to a server or in a Referer. It answers every code the same way (no existence oracle), so it has no Rack::Attack throttle; the claim endpoint has one. `CURRENT_GUAM_APP_URL` must be `https` in production (`http` only in development and test) with no userinfo, query or fragment; otherwise `/s/` returns `503` (empty body on `HEAD`).
- **Claim lock order.** `ConsumerAuthLock` for the member (advisory lock, then the account row), then the `reward_qr_codes` row `FOR UPDATE`. Expiry is checked, and `claimed_at` written, with the time read after the code lock (the last one taken). The unique `idempotency_key` and the partial unique index on `reward_ledger_entries.reward_qr_code_id` back this up.
- **Ledger.** `reward_ledger_entries` refuses `UPDATE` always. `DELETE` and `TRUNCATE` are refused unless the transaction set `ambros.reward_ledger_purge = 'on'` (only `PreviewPiiPurgeJob` does) and the database marker is `preview`, `development` or `test`. Account closure anonymizes the member and keeps the ledger.
- **Claims and the preview purge.** A claimed card can't be unclaimed or moved to another member. The one exception is the preview purge, which uses the same window and marker check: it deletes the purged members' ledger entries and resets their cards (`claimed_by_consumer_id` and `claimed_at` both cleared; on `PURGE_ALL`, every claimed card), so printed demo cards can be scanned again. It never deletes batches or codes. Production never resets a claim. The purge locks the code rows it resets (every code on `PURGE_ALL`) before deleting ledger rows, so a claim running alongside it waits and then claims a reset card. It deletes only the ledger rows it owns (the purged accounts' entries, the locked codes' entries, and on `PURGE_ALL` entries with no code), so a card from a batch created mid-purge keeps its claim and its ledger row. Outside the purge, clearing a claimant is allowed only through the foreign key's `SET NULL` once the account row is really gone.
- **Voiding** locks the batch row and checks `voided_at` under the lock (`RewardQrBatchVoider`), so two staff voiding at once write one void and one audit row.
- **Tobacco.** Database triggers refuse a QR batch on a tobacco brand, and refuse moving a brand on a batch (or its category) into tobacco. The models return the same refusal as a `422`, and deleting a brand that a batch references is `422 brand_in_use` (including a batch that commits mid-delete and trips the foreign key). The triggers read the brand `FOR SHARE` and its category `FOR KEY SHARE`. A slug change takes `FOR UPDATE` (slug has a unique index), so a batch insert, a brand move and a category rename to tobacco running at the same time are serialized on those rows: whichever commits second sees the other and is refused (two-connection specs cover both orders). Ordinary category edits (name, sort order) don't conflict, so the CMS loader, which updates categories before brands, can't deadlock with a batch insert. Every trigger function in this feature pins `search_path = pg_catalog, public, pg_temp` and names `public.<table>`, so a session's temp table can't shadow what a guard reads.
- **Card PDF.** A long brand name shrinks to 8pt, then is truncated with "...", measured with Helvetica's metrics so it stays inside the card; the code and expiry lines never move.
- Per-IP and per-member limit: `REWARDS_CLAIM_RATE_LIMIT` (20) per `REWARDS_RATE_PERIOD_SECONDS` (600), with the same suffix and trailing-slash matching as the other Rewards throttles. Every throttle matches on `Rack::Attack.path_of(req)` (repeated slashes squeezed). Rack::Attack already rewrites `PATH_INFO` with Rails' own path normalizer before throttling, so this is a second guard; the request specs cover `//` variants either way.
- `REWARD_QR_SHORT_LINK_BASE_URL` (optional) sets the host printed in the QR. By default it is the API host the admin called.

### Printed codes from the legacy vendor

Current and Rails read [the same reviewed patterns](config/legacy_reward_patterns.json). The examples are synthetic. Configure exact HTTPS origins and either a path with a single query parameter (`path` of `/` and `query` of `qr`) or a final path segment (`path` of `/c/:code`, no `query`). The camera and typing sheet also accept the bare code. Choose distinct formats that do not overlap native codes or each other.

Rails checks the patterns at boot and Current checks them at build time. Use ASCII letters, digits, underscores, hyphens, character classes such as `[A-Z0-9]` and fixed repeats such as `{6}`. The expression and the matched code each have a 128-character limit. Matching covers the whole code. Keep `caseInsensitive` false unless the printed format explicitly ignores case. When true, Rails uppercases the code before hashing it. Do not change case rules for an imported format.

Before cutover, confirm the approved origins and formats, native Rewards mode, a 200 shell rewrite, and no-referrer and no-store headers on each landing. The first URL reaches the hosting provider. Exclude it from log exports and analytics. Current replaces it with `/scan` and keeps a pending code in this tab’s `sessionStorage` for ten minutes. Reloading can restart Join or sign-in without another scan. Closing Join keeps the scan. Cancel scan, an underage refusal, expiry or submitting the claim clears it. If storage is unavailable, rescan after a reload.

#### Import and void

Use an Owner session with the staff two-step sign-in policy enabled. Send a JSON POST to `/api/v1/admin/legacy_reward_imports`. Set `csv` to the UTF-8 file contents (up to 2 MiB). Preview first with `dry_run` set to true. Check `new_codes`, `unchanged`, `rekeyed` and `batches` before resending with the JSON boolean false. Both operations record the actor, request ID and counts in the Rewards activity log. Keep the source file private and out of Git.

```csv
code,batch_id,points,valid_from,valid_until,use_policy
SYN-aBc123456789,synthetic-A,35,2026-01-01T00:00:00Z,2028-01-01T00:00:00Z,single_use
SYN-000000000002,synthetic-B,10,2026-01-01T00:00:00Z,2028-01-01T00:00:00Z,per_member_once
```

Use a separate batch reference of 1–64 letters, digits, underscores or hyphens. All codes in a batch share the same 1–1000 points, policy and validity window (RFC 3339 with whole seconds and an explicit offset, start inclusive, end exclusive). Matching rows can be imported again. A changed batch, reassigned code or invalid row rejects the whole file. Reconcile prior uses before importing eligible codes at cutover.

To stop a batch permanently, use the same Owner authentication to POST to `/api/v1/admin/legacy_reward_batches/:reference/void` with the batch reference in the path. Verify HTTP 204 and the actor and batch in the Rewards activity log. Repeating the request or importing the file again leaves the batch voided. Claims return 410 with `qr_code_void`. Existing credits and points expiry stay unchanged.

The client posts `source` set to `legacy` and the printed `code` to the existing claims endpoint. The API stores only HMAC-SHA256 over `legacy:v1:` followed by the normalized code. The unique ledger key uses the code row ID, plus the member ID for per-member use. A duplicate returns 409. Missing and future batches share a response. Preserve both legacy tables and their IDs during recovery. A CSV alone cannot restore claim identity.

#### Rotate the printing key

1. Keep `REWARD_QR_HMAC_KEY` stable between rotations. Before rotating, verify you have all original imports and no outstanding cards from an earlier rotation. Pause imports and printing during the change.
2. In the API secret manager, put the old key in optional `REWARD_QR_HMAC_PREVIOUS_KEY` and set a fresh random `REWARD_QR_HMAC_KEY` of at least 32 characters. Roll out both values together to every API and printing process. Verify a prior card still resolves before resuming issuance.
3. Dry-run each original import. Expect zero new codes. Reconcile `rekeyed` and `unchanged` against the original inventory, then commit the import. It changes the hash in place. Repeat the preview and confirm zero new and zero rekeyed codes. Verify a previously used code still returns 409.
4. Keep the previous key until all legacy rows have been updated and every native card printed with the old key has expired or been withdrawn. Native card tokens cannot be recovered from their hashes. Only then remove the previous key. Never replace it while older cards still depend on it.
