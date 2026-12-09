---
name: verify-ambros
description: Repeatable verification checklist and automated commands for Ambros Inc. (apps/ambros), Unified Staff Admin (apps/admin), Rails API (api/), and Q5 21+ age-gate compliance.
---

# Verify Ambros Platform (`ambros-platform`)

Use this skill for Phase 1 acceptance walkthroughs, pre-merge verification, and live preview audits of `ambros.shimizu-technology.com`, `admin-ambros.shimizu-technology.com`, and `ambros-api.shimizu-technology.com`.

## Public-Repo Evidence Rule (`QA-05`)

- `Shimizu-Technology/ambros-platform` is **PUBLIC**.
- NEVER commit QA screenshots, recordings, HAR files, real employee names/emails, real résumés, or `555-01xx` demo numbers to this repository.
- Save local QA evidence outside git under `~/.local/state/verify/ambros/<run-id>/`.
- Use T3 `preview_*` with `reuseExistingTab: false` and `profileId: "incognito"` for browser walkthroughs (`QA-01`), and clean up every local process/tab you start per `local-dev-lifecycle`.

---

## 1. Automated Verification Commands (Run Before Any Release / PR)

### Backend (Rails API — Isolated Postgres Test DB)

```bash
cd api
AMBROS_TEST_DATABASE=ambros_platform_test_verify RAILS_ENV=test bundle exec rails runner \
  'cfg = ActiveRecord::Base.connection_db_config.configuration_hash; puts "DB=#{cfg[:database]} HOST=#{cfg[:host]} PORT=#{cfg[:port]}"'
AMBROS_TEST_DATABASE=ambros_platform_test_verify RAILS_ENV=test bundle exec rails db:drop db:create db:schema:load db:seed
AMBROS_TEST_DATABASE=ambros_platform_test_verify bundle exec rspec
bundle exec rubocop
```

### Frontend, Build Gates, Hygiene & Secret Scan

```bash
pnpm lint
pnpm typecheck
pnpm test
# Production builds refuse to run without a non-preview media CDN (the prerendered hero only trusts this host):
SITE_INDEXABLE=false PLATFORM_MODE=production VITE_MEDIA_BASE_URL=https://media.ambrosguam.com pnpm build
pnpm check:indexability
PLATFORM_MODE=production pnpm check:age-gate
pnpm check:hygiene
gitleaks git --verbose --redact --no-banner .
```

### Playwright Ambros Age-Gate E2E Suite (Q5 Acceptance Tests)

```bash
# Hermetic local run against built apps/ambros preview server:
pnpm test:e2e:ambros   # runs e2e/ambros-age-gate.spec.ts + e2e/ambros-hero-mosaic.spec.ts + e2e/ambros-desks-journey.spec.ts

# Live preview run against deployed ambros.shimizu-technology.com:
E2E_BASE_URL=https://ambros.shimizu-technology.com pnpm exec playwright test e2e/ambros-age-gate.spec.ts
```

---

## 2. Phase 1 User Journey Walkthroughs (`J1.1`–`J1.4`)

Run at both **Desktop (`1280×800`)** and **Mobile (`390×844` & iPhone SE `375×667`)** viewports. Confirm zero horizontal overflow (`UI-01`), single nav toggle (`UI-04`), zero emoji chrome (`UI-05`), and consistent header spacing (`UI-08`).

### `J1.1` — Cold-User B2B Buyer, Heritage Truck Timeline, Current Guam Link & Brand Search (iPhone Safari)

- **Least technical user & friction limit:** A Guam store owner on an iPhone reaches `"Become a Customer"` in 1 tap, spots the `Current Guam ↗` link without hunting, and searches a brand in `<= 2` taps without help text.
- **Steps:**
  1. Open `https://ambros.shimizu-technology.com` cold on iPhone: verify the v4 mosaic hero (`Generations serving Micronesia.`) forms the Harmon photo on scroll and on Play and settles on the full photo (settled photo under `prefers-reduced-motion`, on short screens and with JS off), drag the 1960s/Harmon HQ Then/Now split (pointer drag + keyboard arrows + static side-by-side under `prefers-reduced-motion`), drive the heritage road (arrows, taps, keyboard, swipe; the panel and truck crest follow the company), and confirm the 3 doors (`01 Become a Customer`, `02 Explore Careers`, `03 Brand Partners`) in careers and contact plus the near-black `"Håfa adai."` footer. Flag a mosaic photo (`shows_minors`, `needs_supplier_clearance` or `depicts_alcohol_or_tobacco`) in admin and confirm it leaves the public mosaic on the next load.
  2. Scroll / step through the **Ambros delivery truck road timeline**: confirm the illustrated Ambros delivery truck (clean company livery only — zero beer logos) moves across milestones with roving `tabIndex` and 44px route markers.
  3. Verify the `Current Guam ↗` (`21+`) header link (visible on mobile outside the drawer too) and text-and-logo pre-footer card (strictly text + SVG wordmark, zero alcohol imagery) are unmistakably clickable and route to `/current-guam` in Phase 1 (never un-gated live `currentguam.com`).
  4. Tap `"Become a Customer"` (`/contact`) and submit a test inquiry (verifying the clear `"Preview Mode — this test submission was routed to a sandbox inbox and was NOT sent to Ambros HR/Sales."` confirmation). Also verify `bulk_event` rejects missing `attested_21_plus=true` (`422`) and `sponsorship` sets `is_individual_team_request=true` for `individual_team` requests.
  5. Go to `/brands`, confirm all 7 divisions render with `21+` badges on regulated categories, filter chips scroll cleanly (`UI-01`), and URL params survive reload (`UX-05`).
  6. Search `"Bud Light"` while unverified:
     - Verify typing NEVER opens `#age-gate` mid-keystroke.
     - Verify the result row is text-only (`"21+ — Verify age to view"`) with no logo / zero `<img>` tags and zero tobacco suggestions.
  7. Tap the gated result row (`#age-gate` opens in place with `#app` marked `inert`), enter an **under-21 DOB first** (verify lockout persists across refresh/deep-links while open non-alcoholic and `/careers` routes still work).
  8. Reset via the preview footer (`"Reset age gate"`), enter a **valid 21+ DOB**, and verify Beer/Wine/Liquor unlock (and gated `/brands/:slug` uses neutral `/og-21-plus.png` `og:image` + `"21+ only."`), while `/brands/tobacco` shows only plain-text corporate manufacturer names + statutory 21+ Guam `11 GCA Ch. 6` notice (zero `<img>` tags, zero `og:image`).
- **Observable result:** Smooth 60fps interaction, zero horizontal scroll, routed inquiry lands in `admin-ambros` + Resend sandbox email arrives at `admin@shimizu-technology.com` (never a personal Gmail address, `QA-05`), and all 21+/tobacco rules hold.

### `J1.2` — Full Configurable Online Application + PDF Option & HR-Only Résumé Isolation (iPhone + Desktop)

- **Least technical user & friction limit:** A warehouse/driver applicant on a phone finishes the default quick-apply online form (+ PDF/JPG upload) in `<= 4` minutes (`<= 8` minutes for an expanded multi-section template) without creating an account, OR downloads the official printable PDF in 1 tap.
- **Steps:**
  1. In `admin-ambros` as global `hr_manager` (MFA verified), add a custom screening question (e.g., `"Valid Guam Chauffeur's License?"`) to Warehouse/Driver and confirm adding prohibited fields (`"SSN"`, DOB, gov ID, bank, protected class) returns `422`.
  2. On iPhone `/careers`, verify open jobs filter by island/division and both `"Download PDF Application"` (`/api/v1/public/jobs/:slug/application.pdf`) and `"Apply Online"` (`/careers/:slug/apply`) + applicant privacy notice (`/privacy`) appear.
  3. Submit the online application with a synthetic PDF/JPG upload (presigned POST → `incoming/` quarantine → magic-byte verification → `resumes/{app_id}/`) and confirm preview confirmation copy (`"Preview Mode — this test submission was routed to a sandbox inbox and was NOT sent to Ambros HR/Sales."`).
  4. Sign into `admin-ambros` as `hr_manager`, review the preserved immutable question snapshot + answers, download the attachment via 60s signed/streamed link (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` + non-PII `audit_logs` entry), move status `new → reviewing`, and close the posting.
  5. Sign in as `marketing`, `rewards_ops`, Saipan `branch_manager`, and Saipan branch-scoped `hr_manager` and confirm all see `Access Denied` (`403`) on Guam's HR applicant inbox and résumés.
- **Observable result:** Custom screening question appears live immediately and stays snapshotted on submitted applications; HR downloads résumé cleanly; unauthorized roles see `Access Denied` (`403`); closing the job hides it from `/careers` and rejects direct POSTs (`422`).

### `J1.3` — Live Two-Phone Admin Edit & Multi-Island Branch Control (iPhone + Phone/Desktop)

- **Least technical user & friction limit:** An Ambros manager on a phone posts a holiday/typhoon banner or updates island hours in `<= 5` taps.
- **Steps:**
  1. As `super_admin` in `admin-ambros`, publish an expiring Harmon holiday-hours Announcement Banner and add a new gated brand with `New Arrival` (`new_until` = next month) tagged to Guam + Saipan.
  2. Refresh `ambros.shimizu-technology.com` immediately (without waiting for a Netlify rebuild) and verify both the live Announcement Banner AND that deep-linking to the brand-new un-prerendered `/brands/:slug` starts gated.
  3. Sign in as `branch_manager` for MarPac Saipan, update Saipan warehouse hours, verify `/oceania/saipan-marpac` updates immediately (with live Saipan time and respectful link to `https://currentcnmi.com`, plus live local clocks across `/oceania/:slug` hubs including American Samoa `Pacific/Pago_Pago` UTC−11), and verify Guam HQ & global banners show `Access Denied` (`403`).
- **Observable result:** Live API hydration reflects edits immediately without waiting for a rebuild; branch isolation holds strictly.

### `J1.4` — Empty & Pre-Data States Check (Desktop/iPhone)

- **Steps:** View an island branch with 0 open jobs, search for a nonexistent brand, filter for `New Arrival` when none are active, and confirm degraded API fetches display calm plain-English Retry states.
- **Observable result:** Clean, intentional empty states with helpful next actions (zero blank containers or raw errors).

---

## 3. Q5 Age-Gate Acceptance Matrix (Ambros-Applicable)

| Test  | Requirement                                                                                                                         | Verified By                                         |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `#1`  | Cold gated load with JS disabled shows only opaque `#age-gate`, zero alcohol/product images                                         | `e2e/ambros-age-gate.spec.ts`                       |
| `#2`  | Pre-hydration submit before JS bundle loads passes cleanly, zero DOB in URL/logs                                                    | `e2e/ambros-age-gate.spec.ts`                       |
| `#3`  | Returning verified visitor sees zero frames of `#age-gate`                                                                          | `e2e/ambros-age-gate.spec.ts`                       |
| `#4`  | Prerendered HTML contains `<h1>` + copy; `#age-gate` carries `data-nosnippet`                                                       | `e2e/ambros-age-gate.spec.ts` & `check:age-gate`    |
| `#5`  | DOB boundary matrix (`-21y` pass, `-21y+1d` fail, Feb 29 non-leap year, invalid dates)                                              | `e2e/ambros-age-gate.spec.ts` & `packages/age-gate` |
| `#6`  | Post-fail lockout persists across Back/Refresh/deep-links; open Ambros routes remain open                                           | `e2e/ambros-age-gate.spec.ts`                       |
| `#7`  | No `bday-*` autocomplete, iPhone SE `375×667` keypad reachability, 0 serious axe issues, **plus manual Mac/iPhone VoiceOver check** | `e2e/ambros-age-gate.spec.ts` + manual VoiceOver    |
| `#8`  | Unverified `/brands` search renders text-only 21+ row (no `<img>`), excludes tobacco                                                | `e2e/ambros-age-gate.spec.ts` & `Brands.test.tsx`   |
| `#11` | Zero network requests to analytics/pixel hosts before passing the gate                                                              | `e2e/ambros-age-gate.spec.ts`                       |
| `#12` | Host-only `ambros_age` cookie (no `Domain=`), session default, never satisfies `cg_age`                                             | `e2e/ambros-age-gate.spec.ts`                       |
| `#13` | Production bundle strips `"Reset age gate"` and preview helpers                                                                     | `PLATFORM_MODE=production pnpm check:age-gate`      |
| `#14` | Every inline `<script>` SHA-256 hash matches `dist/_headers` CSP                                                                    | `pnpm check:age-gate`                               |

> **Manual Accessibility Gate (`Q5 #7`):** Automated Playwright + `@axe-core/playwright` checks verify DOM semantics, focus attributes, and 0 serious/critical axe violations, but **VoiceOver** speech/focus announcement on `#age-gate` (Mac VoiceOver + iPhone Safari VoiceOver) **must** be checked manually before release.

---

## 4. Preview Hygiene, `noindex`, CSP, OG Unfurl & S3 Checks

Run against live preview headers once deployed:

```bash
# 1. Four-layer noindex + Permissions-Policy + single-source CSP with SHA-256 hashes
curl -sI https://ambros.shimizu-technology.com/ | grep -iE "x-robots-tag|permissions-policy|content-security-policy|x-content-type-options"
curl -s https://ambros.shimizu-technology.com/robots.txt

# 2. Non-JS OG unfurler verification (Edge Function og-meta)
curl -s https://ambros.shimizu-technology.com/brands/tobacco | grep -iE "og:|twitter:|11 GCA"
# Expected: corporate title + Guam 11 GCA Ch. 6 description ending in "21+ only." and ZERO og:image

curl -s https://ambros.shimizu-technology.com/events/sample-event | grep -iE "og:|twitter:"
# Expected: neutral "Ambros Inc. · 21+ · Enjoy Responsibly" + /og-21-plus.png, zero alcohol copy

# 3. Preview PII Purge & Evergreen Promotion Safety Checks (API)
# - Verify `preview:purge_pii` runs ONLY when PLATFORM_MODE=preview AND DB marker=preview.
# - Verify `cms:promote_content MODE=export` exports zero PII/staff/campaign rows, strips preview public_url, and coerces newly promoted jobs to draft (while preserving live status on re-promotion).
# - Verify S3 private bucket has Block Public Access ON, CORS restricted to preview/prod origins, and 24h lifecycle expiry on `incoming/`.
```

---

## 5. Recurring Jobs (Solid Queue in Puma)

Solid Queue runs inside the API's Puma process and runs `api/config/recurring.yml` (see `api/README.md`, "Background Jobs"). Preview uses the `production:` section, because it boots with `RAILS_ENV=production` and `PLATFORM_MODE=preview`.

```bash
# Local: boot Puma with Solid Queue in-process against your own dev database, then watch the log.
cd api
AMBROS_DEV_DATABASE=<your_dev_db> AMBROS_TEST_DATABASE=<your_test_db> bundle exec puma -C config/puma.rb -p 3018
# Expect "Started Supervisor(async)", "Started Dispatcher", "Started Worker" and "Started Scheduler".
# Development has no recurring section, so the scheduler only starts if you point it at a schedule, e.g.
#   SOLID_QUEUE_RECURRING_SCHEDULE=<file with a development: section and "every minute">
```

On the deployed API (Render shell, read-only checks):

```bash
bin/rails runner 'p SolidQueue::Process.pluck(:kind, :last_heartbeat_at)'   # Supervisor(async), Dispatcher, Worker, Scheduler alive
bin/rails runner 'p SolidQueue::RecurringTask.pluck(:key, :schedule)'        # careers_retention_purge, clear_solid_queue_finished_jobs (+ preview_pii_purge on preview only)
bin/rails runner 'p SolidQueue::RecurringExecution.group(:task_key).maximum(:run_at)'  # last scheduled run per task (kept 1 day)
bin/rails runner 'p AuditLog.where(action: %w[careers.retention_purge preview.pii_purged]).order(:id).last(4).map { |a| [a.action, a.created_at] }'
bin/rails runner 'p SolidQueue::FailedExecution.joins(:job).pluck("solid_queue_jobs.class_name", :created_at)'
```

- Each daily run leaves a `careers.retention_purge` (3am UTC) and, on preview, a `preview.pii_purged` (4am UTC) row in `audit_logs`, and logs `Performed <JobClass> … from SolidQueue(default)`.
- On a `PLATFORM_MODE=production` service `preview_pii_purge` must be absent from `SolidQueue::RecurringTask` (the ERB gate in `recurring.yml`), and there must be no `preview.pii_purged` audit row. If someone enqueues the job there by hand it fails with `PreviewPiiPurgeJob::PreviewOnlyOperationError` and deletes nothing.
