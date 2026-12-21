# Production launch

Leave the preview sites, root `render.yaml` and `apps/*/netlify.toml` alone. The [production templates](../../deploy/production/) take effect only when the family connects **new** services to them. Replace every `.invalid` hostname and `private-bucket.s3.region.amazonaws.com` in the production files before use. Keep account identifiers, credentials, hook URLs and private addresses in the provider settings or the team's vault.

**Phone sign-in texts are off until the sender is registered.** Production requires `OTP_DELIVERY_MODE=sms`. [ConsumerOtpDelivery](../../api/app/services/consumer_otp_delivery.rb) texts codes through ClickSend, but only once `SMS_SIGN_IN_ENABLED=1` and the ClickSend credentials are set; until then phone codes return 503 and the app points members to email sign-in. Register the sender and turn texting on with [SMS sender registration](sms-sender-registration.md). The Current Guam template starts with Events only. Keep native Rewards closed until phone delivery, email sign-in, consent, refresh and QR claims pass end to end. Keep the API switch off independently of the app mode. Follow the [Rewards cutover runbook](rewards-cutover.md) to rehearse, open or roll back.

## Permanent secrets

**Both keys must survive any migration or handover. Never rotate casually.** Store each original in the owner's secret vault before entering it in Render. Render must never hold the only copy. Before launch, migration or handover, have the owner verify recovery of both originals without exposing the values. Restore them unchanged with the database.

- [`REWARD_QR_HMAC_KEY`](../../api/app/services/reward_qr_token.rb) authenticates printed reward codes. Losing or replacing it invalidates every code already printed.
- [`MARKETING_CONSENT_KEY`](../../api/app/services/marketing_consent_key.rb) protects email consent, confirmation and unsubscribe links. Losing or replacing it breaks every unsubscribe link already sent, prevents matching existing opt-outs and disrupts member email sign-in.

## Launch order

1. **Family and Shimizu** agree on the release branch, plan, region, domains, sending identities, staff owner, alert recipients and Rewards destination. Save existing DNS records, deploy IDs and the last working configuration privately. Check the database recovery point and who can restore it.
2. **Prepare isolated accounts and data.** Use production Postgres, separate private and media buckets, a public media CDN, a production Clerk instance, Turnstile and Resend. Match the API and Current Guam under the same registrable domain over HTTPS for the `SameSite=Lax` refresh cookie. Allow the exact admin origin in Clerk. Register both public hosts on the Turnstile widget. Verify the sending domains and configure the signed `https://api.current.example.invalid/api/v1/webhooks/resend` endpoint for delivered, bounced, complained, opened and clicked events.
3. **Fill in the API.** Use [Render's custom Blueprint path](https://render.com/docs/blueprint-spec) `deploy/production/render.yaml`. Confirm the marked plan and region examples with the family and choose a plan that supports pre-deploy commands. Check the source branch and leave automatic deploys off. Enter the `sync: false` values privately. Omit unused optional entries from the initial Blueprint if prompted, including the build hook until the site exists. Add those values directly in the service settings when needed. Before the first deploy, independently verify the production DB host and database name. The pre-deploy command migrates **before** initializing the marker. Never point it at preview.
4. **Verify the API before building the sites.** Expect the marker `production`, `platform:verify_mode` to pass, `/up` to return 200 and a manual `/up/deep` check to confirm database and queue health. Keep periodic deep checks at most hourly. Load approved evergreen content only, copy the corresponding media objects under their existing keys and check public URLs. Exclude preview users, submissions, transactions and sample data. Verify private bucket CORS allows presigned POSTs from Ambros and admin, and anonymous reads fail.
5. **Build admin first** using the package directory below. Verify the approved staff owner can sign in, configure family inquiry and HR recipients and check the job alert alias. Build Current and Ambros with indexing off. Test admin uploads, a public application upload and inquiry, approved mail delivery, Current events, QR routing and direct page reloads. Check actual CSP, robots headers, redirects and 404s. Check the Ambros build fetched site settings and the sitemap includes published slugs. Add the production-only Ambros build hook after the initial content load if CMS edits should rebuild the site.
6. **Cut over** only after approval and the [security checks](#security-checks). Verify DNS, certificates and API host authorization on the final names. Enable Ambros indexing as described below, verify canonical links, robots and sitemap, then recheck forms, alerts, queues and error rates. Keep the former deployment available through acceptance.

**Rollback.** Pause publishing and writes if data is at risk. Restore the last working DNS targets or previous site deploys, and the matching API image and environment if compatible with the migrated schema. For incompatible migrations, keep writes paused and have the database owner reconcile new writes before restoring a verified backup or applying a forward fix. Preserve production keys, marker, consent records and private objects. Never repoint production at preview.

## Security checks

### Private bucket (F2)

Run `bin/rails launch:verify_private_bucket` from `api/` in the production service environment. It uses the existing private storage credentials and reads only bucket settings. Expect four passes and exit status zero. If a setting is missing or unreadable, check it directly in S3 before sign-off. Keep the results private.

- [ ] In Permissions, confirm all four bucket **Block Public Access** controls are on.
- [ ] In Properties, confirm **Default encryption** shows a server-side encryption algorithm.
- [ ] In Properties, confirm versioning has never been enabled. For **Enabled** or **Suspended**, check Management for an enabled [lifecycle rule](https://docs.aws.amazon.com/AmazonS3/latest/userguide/intro-lifecycle-rules.html) that expires noncurrent versions across the whole bucket after one day, with no versions retained by count.
- [ ] In Management, confirm an enabled rule expires current objects under exactly `incoming/` after one day, without tag or size restrictions. This clears abandoned [media uploads](../../api/app/models/media_upload.rb).

[Careers retention](../../api/app/jobs/careers_retention_purge_job.rb) and [one-time QR print PDFs](../../api/app/services/reward_qr_print_file.rb) rely on [`delete_object`](../../api/app/services/private_document_storage.rb). A delete can leave recoverable versions behind. One day is the expiry setting. S3 processes deletions asynchronously.

### Production Clerk instance (S5)

- [ ] Restrict sign-up to invitations. In a fresh browser session, confirm an uninvited account cannot register.
- [ ] Require email verification. Confirm an invited staff account must verify the invited address before the first successful admin request.
- [ ] Inspect a fresh [session token](https://clerk.com/docs/guides/sessions/session-tokens) locally without saving or sharing it. Map `email` to the invited address and `email_verified` to its verification status (boolean `true` for a verified address). The [admin controller](../../api/app/controllers/api/v1/admin/base_controller.rb) requires both to link an unlinked, active invitation that has no delivery failure. After linking, it looks up staff by `sub` and rejects deactivated accounts.
- [ ] Check the [verifier](../../api/app/services/clerk_staff_jwt_verifier.rb) accepts the RS256 session through `GET /api/v1/admin/me`. Production requires `exp`, `iat`, a nonblank `sub` and `iss` matching `CLERK_ISSUER`. Set `aud` to match if `CLERK_STAFF_AUDIENCE` is configured. For launch, verify `azp` is the exact admin origin from `ADMIN_APP_URL` and appears in `ALLOWED_ORIGINS`. A supplied `nbf` must allow use and any nonblank `lane`, `actor_lane` or `token_type` must mean `staff` (case-insensitive).
- [ ] Verify the `mfa_verified` result on `/api/v1/admin/me` before and after a second factor. An `fva` array takes precedence and only a nonnegative integer at index 1 counts. Without that array, map `mfa_verified` to actual second-factor verification (boolean `true`) or supply `mfa` in the `amr` array. Never hardcode success. A separate custom claim is optional when Clerk supplies `fva`.
- [ ] In [session settings](https://clerk.com/docs/guides/secure/session-options), confirm **Maximum lifetime** and **Inactivity timeout** are enabled and match the approved durations. Check that an active session expires at the lifetime limit and that closing the app past the inactivity limit requires sign-in again.

### Accepted risk at launch (F1)

On December 21, 2026, the owner decided to launch without mandatory staff two-step sign-in. A compromised first factor can grant access even to sensitive staff functions.

- [ ] As an Owner, open **Staff** and confirm **Require two-step sign-in** is off. To require it later, verify Owners can complete a second factor first, then enable the [switch](../../api/app/models/staff_security_setting.rb). No deploy is needed. From the next admin request, Owners and staff with effective view or manage access to any sensitive permission need second-factor proof on every admin request, including reads. Confirm a session without proof gets 403 `staff_mfa_required` and a verified session succeeds.

### Client IP behind Render (S2)

- [ ] Confirm preview and production use the same proxy path and trust settings. With `PLATFORM_MODE=preview`, use an authenticated staff session to call `GET /api/v1/admin/me/client_ip` through the Render edge. Compare `remote_ip` (Rails `request.remote_ip`) and `rack_attack_ip` (the admin throttle's `req.ip`) against the visitor's known public IP. Repeat from a second network. Both values must follow the visitor. A missing value or shared edge address fails the check. Keep addresses private.
- [ ] If either differs, verify the forwarding chain and set [`config.action_dispatch.trusted_proxies`](https://api.rubyonrails.org/classes/ActionDispatch/RemoteIp.html) to the confirmed proxy ranges, including any required defaults. Rack resolves IPs separately. Check its proxy trust and Render's forwarding configuration too, then repeat both tests. If production routing differs, verify both readings with temporary private instrumentation on the production path before cutover. Remove it afterward. Keep the diagnostic disabled in production.

## Netlify sites

Use the [monorepo package directory setting](https://docs.netlify.com/build/configure-builds/monorepos/) on each new site. Leave the base at the repository root (`.`), use Node 22 and select the approved production branch. Disable branch and PR deploys for these sites. Edit values already in TOML there, since they take precedence over UI values. Enter the public widget, Clerk and optional browser monitoring keys in the relevant site's build settings. Rebuild after changing build variables.

| Site and custom domain placeholder       | Package directory                                                         | Build command (unchanged)                | Publish (unchanged) |
| ---------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------- | ------------------- |
| Ambros · `ambros.example.invalid`        | [deploy/production/ambros](../../deploy/production/ambros/netlify.toml)   | `pnpm --filter @ambros/web... build`     | `apps/ambros/dist`  |
| Current Guam · `current.example.invalid` | [deploy/production/current](../../deploy/production/current/netlify.toml) | `pnpm --filter @ambros/current... build` | `apps/current/dist` |
| Admin · `admin.example.invalid`          | [deploy/production/admin](../../deploy/production/admin/netlify.toml)     | `pnpm --filter @ambros/admin... build`   | `apps/admin/dist`   |

Keep each template's full `build.ignore` command. [The ignore script](../../scripts/netlify-ignore.sh) watches that app, its imported packages, build scripts and workspace inputs, plus its own production TOML. It checks lockfile scope and builds if history is missing or uncertain. When app dependencies or routes change, compare the corresponding preview and production files. Keep generated CSP in `dist/_headers` only. All sites retain `nosniff` and use production API, image and optional Sentry origins.

- **Ambros** uses [an explicit edge functions directory](https://docs.netlify.com/build/edge-functions/optional-configuration/) for `og-meta` on brands and events. Change the forced `/current-guam` 302 to the Current origin. Keep legacy 301/410 rules, page shells, final 404, camera disabled and Turnstile. Allow the private upload origin in `connect-src`. At cutover set `SITE_INDEXABLE=true` only in this template with `CONTEXT=production` and `SITE_URL=https://ambrosguam.com`, the only [approved host](../../apps/ambros/SEO.md). Tobacco and raw shells stay noindex.
- **Current Guam** keeps noindex, camera for self, Turnstile, the manifest type, no referrer on scan and short links, and no storage caching on `/s/*`. Keep generated `_redirects` before the 404 fallback. Confirm a distinct trusted HTTPS destination for older Rewards links even in `off` mode. A code can be forwarded there. Never send it to an unapproved host.
- **Admin** keeps noindex, camera disabled, frame denial and the `/*` rewrite to `/index.html` with status 200. The live Clerk publishable key determines the Clerk CSP origin. Use the production private upload origin and production media hosts.

## Environment checklist

Required means needed for this launch, including working integrations. Optional entries can stay unset unless their stated feature applies. Automatic entries come from the runtime. Examples are placeholders. Keep every `VITE_*` value safe for public distribution.

### API on Render

| Variable                                       | Need      | Provider       | Example                                                                                        | Purpose                                                                                                     |
| ---------------------------------------------- | --------- | -------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `RAILS_ENV`                                    | Required  | Shimizu        | `production`                                                                                   | Rails runtime                                                                                               |
| `PLATFORM_MODE`                                | Required  | Shimizu        | `production`                                                                                   | Match the database marker and enforce delivery rules                                                        |
| `CURRENT_REWARDS_API_ENABLED`                  | Optional  | Shimizu        | `false`                                                                                        | Only exact `true` opens production. Other modes default open unless exactly `false`.                        |
| `OTP_DELIVERY_MODE`                            | Required  | Shimizu        | `sms`                                                                                          | Production phone delivery mode, even with Rewards hidden                                                    |
| `EMAIL_DELIVERY_MODE`                          | Required  | Shimizu        | `live`                                                                                         | Send to real recipients                                                                                     |
| `DATABASE_URL`                                 | Required  | Neon           | `postgresql://USER:PASSWORD@POOLER/DB?sslmode=require`                                         | Dedicated pooled production database                                                                        |
| `SECRET_KEY_BASE`                              | Required  | Shimizu        | `<rails-secret>`                                                                               | Rails signing and derived keys                                                                              |
| `ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY`         | Required  | Shimizu        | `<primary>`                                                                                    | Encrypt personal data                                                                                       |
| `ACTIVE_RECORD_ENCRYPTION_DETERMINISTIC_KEY`   | Required  | Shimizu        | `<deterministic>`                                                                              | Deterministic encrypted columns                                                                             |
| `ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT` | Required  | Shimizu        | `<derivation-salt>`                                                                            | Derive column encryption keys                                                                               |
| `REWARD_QR_HMAC_KEY`                           | Required  | Shimizu        | `<random-32-plus-characters>`                                                                  | **Permanent, owner vault.** Preserve across handovers for printed codes                                     |
| `MARKETING_CONSENT_KEY`                        | Required  | Shimizu        | `<different-random-32-plus-characters>`                                                        | **Permanent, owner vault.** Preserve across handovers for consent and unsubscribe links                     |
| `INQUIRY_IP_HASH_SALT`                         | Optional  | Shimizu        | `<inquiry-salt>`                                                                               | Override the encryption salt for inquiry IP hashing                                                         |
| `APPLICANT_IP_HASH_SALT`                       | Optional  | Shimizu        | `<applicant-salt>`                                                                             | Override the Rails secret for applicant IP hashing                                                          |
| `ALLOWED_API_HOSTS`                            | Required  | Family         | `api.current.example.invalid`                                                                  | Sole production host allowlist, comma-separated hostnames without scheme; boot fails if empty               |
| `ALLOWED_ORIGINS`                              | Required  | Shimizu        | `https://ambros.example.invalid,https://current.example.invalid,https://admin.example.invalid` | Exact browser origins for CORS; staff tokens are checked against `ADMIN_APP_URL`                            |
| `API_PUBLIC_URL`                               | Required  | Family         | `https://api.current.example.invalid`                                                          | API domain and member mail links                                                                            |
| `CURRENT_GUAM_APP_URL`                         | Required  | Family         | `https://current.example.invalid`                                                              | QR landings, member links and sole credentialed Rewards origin                                              |
| `AMBROS_SITE_URL`                              | Required  | Family         | `https://ambros.example.invalid`                                                               | Printed careers links                                                                                       |
| `ADMIN_APP_URL`                                | Required  | Family         | `https://admin.example.invalid`                                                                | Invitations and staff links                                                                                 |
| `REWARD_QR_SHORT_LINK_BASE_URL`                | Optional  | Family         | `https://api.current.example.invalid`                                                          | Stable printed QR host serving `/s/:code`, defaults to request base                                         |
| `CLERK_ISSUER`                                 | Required  | Clerk          | `https://clerk.example.invalid`                                                                | Staff token issuer                                                                                          |
| `CLERK_JWKS_URL`                               | Required  | Clerk          | `https://clerk.example.invalid/.well-known/jwks.json`                                          | Staff verification keys                                                                                     |
| `CLERK_SECRET_KEY`                             | Required  | Clerk          | `<server-key>`                                                                                 | Staff invitations                                                                                           |
| `CLERK_STAFF_AUDIENCE`                         | Optional  | Clerk          | `<staff-audience>`                                                                             | Check audience when issued                                                                                  |
| `TURNSTILE_SECRET_KEY`                         | Required  | Cloudflare     | `<widget-secret>`                                                                              | Server bot verification for both public sites                                                               |
| `AWS_REGION`                                   | Required  | AWS            | `<bucket-region>`                                                                              | Private bucket and default media region                                                                     |
| `AWS_ACCESS_KEY_ID`                            | Required  | AWS            | `<storage-key-id>`                                                                             | Scoped bucket access                                                                                        |
| `AWS_SECRET_ACCESS_KEY`                        | Required  | AWS            | `<storage-secret>`                                                                             | Sign storage operations                                                                                     |
| `AWS_SESSION_TOKEN`                            | Optional  | AWS            | `<session-token>`                                                                              | Required with temporary credentials                                                                         |
| `AWS_S3_PRIVATE_BUCKET`                        | Required  | AWS            | `<private-bucket>`                                                                             | Private documents, uploads and bundles                                                                      |
| `AWS_PRIVATE_BUCKET`                           | Optional  | AWS            | `unset`                                                                                        | Legacy private bucket fallback                                                                              |
| `AWS_S3_MEDIA_BUCKET`                          | Required  | AWS            | `<media-bucket>`                                                                               | Separate processed public images                                                                            |
| `AWS_S3_MEDIA_REGION`                          | Optional  | AWS            | `<media-region>`                                                                               | Override media region if different                                                                          |
| `MEDIA_CDN_BASE_URL`                           | Required  | AWS            | `https://media.example.invalid`                                                                | Resolve processed photo keys. Match site image origins                                                      |
| `RESEND_API_KEY`                               | Required  | Resend         | `<sending-key>`                                                                                | Deliver transactional and campaign email                                                                    |
| `RESEND_WEBHOOK_SECRET`                        | Required  | Resend         | `<signing-secret>`                                                                             | Authenticate delivery and suppression events                                                                |
| `RESEND_FROM_EMAIL`                            | Required  | Family         | `alerts@example.invalid`                                                                       | Verified staff and ops alert sender                                                                         |
| `STAFF_INVITE_FROM_EMAIL`                      | Required  | Family         | `invites@example.invalid`                                                                      | Verified staff invitation sender                                                                            |
| `MEMBER_EMAIL_FROM`                            | Required  | Family         | `members@example.invalid`                                                                      | Verified Current Guam sender                                                                                |
| `OPS_ALERT_EMAIL`                              | Required  | Shimizu        | `admin@shimizu-technology.com`                                                                 | Job health alerts. Use only this ops alias, never personal Gmail                                            |
| `EMAIL_CAMPAIGN_CAP_DAYS`                      | Optional  | Family         | `3`                                                                                            | Minimum days between campaigns per member, 1–30                                                             |
| `INQUIRY_RETENTION_MONTHS`                     | Optional  | Family         | `24`                                                                                           | Closed inquiry retention, minimum 24 months                                                                 |
| `NETLIFY_AMBROS_BUILD_HOOK_URL`                | Optional  | Netlify        | `<private-production-hook-url>`                                                                | Trigger debounced Ambros CMS rebuilds                                                                       |
| `NETLIFY_AMBROS_DAILY_CAP`                     | Optional  | Netlify        | `2`                                                                                            | Ambros rebuild attempts per Guam day; 0 turns hook rebuilds off                                             |
| `HAFAPASS_API_BASE_URL`                        | Optional  | Event provider | `https://feed.example.invalid`                                                                 | Enable event polling                                                                                        |
| `HAFAPASS_WEB_BASE_URL`                        | Optional  | Event provider | `https://events.example.invalid`                                                               | Required for event distribution links                                                                       |
| `SENTRY_DSN`                                   | Optional  | Sentry         | `<api-dsn>`                                                                                    | API error reporting                                                                                         |
| `SENTRY_ENVIRONMENT`                           | Optional  | Shimizu        | `production`                                                                                   | Error environment, defaults to platform mode                                                                |
| `SENTRY_RELEASE`                               | Optional  | Shimizu        | `<revision>`                                                                                   | Override release identifier                                                                                 |
| `RENDER_GIT_COMMIT`                            | Automatic | Render         | `<commit>`                                                                                     | Default release identifier                                                                                  |
| `REWARD_QR_HMAC_PREVIOUS_KEY`                  | Optional  | Shimizu        | `unset`                                                                                        | Only during a key rotation: the old key, so printed codes made under it still match. Remove after re-keying |
| `SMS_SIGN_IN_ENABLED`                          | Optional  | Shimizu        | `1`                                                                                            | Turn on texted sign-in codes once the sender is approved. Unset: phone codes return 503                     |
| `SMS_PROVIDER`                                 | Optional  | Shimizu        | `clicksend`                                                                                    | SMS provider, default `clicksend`. `test` works only in development and specs                               |
| `CLICKSEND_USERNAME`                           | Optional  | ClickSend      | `<api-username>`                                                                               | ClickSend API username. Required with `SMS_SIGN_IN_ENABLED`                                                 |
| `CLICKSEND_API_KEY`                            | Optional  | ClickSend      | `<api-key>`                                                                                    | ClickSend API key. Required with `SMS_SIGN_IN_ENABLED`                                                      |
| `CLICKSEND_SENDER_ID`                          | Optional  | Family         | `+10000000000`                                                                                 | Registered number to send from. Blank uses the account's dedicated number                                   |
| `CLICKSEND_INBOUND_TOKEN`                      | Optional  | Shimizu        | `<random-32-plus-characters>`                                                                  | Secret in the inbound webhook URL for STOP, HELP and START. Unset refuses the webhook                       |
| `SMS_DAILY_SEND_CAP`                           | Optional  | Shimizu        | `300`                                                                                          | Most texts (codes and replies) in any 24 hours. Past it, phone codes return 503                             |
| `SMS_KEYWORD_REPLIES_ENABLED`                  | Optional  | Shimizu        | `1`                                                                                            | Default on. `0` stops our STOP, HELP and START replies when ClickSend sends its own                         |
| `OTP_PHONE_COUNTRY_CODES`                      | Optional  | Shimizu        | `1`                                                                                            | Calling codes that may get codes, default `1` (US and Guam). `1671` allows only Guam                        |
| `OTP_PHONE_DAILY_SEND_LIMIT`                   | Optional  | Shimizu        | `10`                                                                                           | Codes one number may ask for in 24 hours while texting, 1–50                                                |

### Netlify build variables

Set `PLATFORM_MODE=production` on every production build. Also copy the API’s `MEDIA_CDN_BASE_URL` for Ambros and admin CSP if the API photo origin differs from their media base. Use the host values from the same release as the API. For both upload origins, copy only the scheme and hostname of the production private bucket's presigned POST URL. A CDN origin here would block uploads.

| Variable                            | Need        | Provider   | Example                                          | Sites and purpose                                                                            |
| ----------------------------------- | ----------- | ---------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `NODE_VERSION`                      | Required    | Shimizu    | `22`                                             | All builds                                                                                   |
| `VITE_PLATFORM_MODE`                | Optional    | Shimizu    | `production`                                     | Ambros mirrors platform mode. Leave unset on Current and admin, which reject conflicts       |
| `SITE_INDEXABLE`                    | Required    | Shimizu    | `false`                                          | All start hidden. Only Ambros switches at cutover                                            |
| `SITE_URL`                          | Required    | Family     | `https://current.example.invalid`                | Each site's own HTTPS origin, no trailing slash. Canonicals, sharing and route checks        |
| `VITE_API_BASE_URL`                 | Required    | Shimizu    | `https://api.current.example.invalid`            | All sites, API origin without `/api/v1`                                                      |
| `VITE_SENTRY_DSN`                   | Optional    | Sentry     | `<public-browser-dsn>`                           | Per-site error tracking and CSP                                                              |
| `VITE_MEDIA_BASE_URL`               | Required    | AWS        | `https://media.example.invalid`                  | Ambros and Current public photos, including Current's `poc-v1/current-guam/` assets          |
| `VITE_TURNSTILE_SITE_KEY`           | Required    | Cloudflare | `<public-widget-key>`                            | Ambros forms and Current Rewards. Pair with API secret                                       |
| `VITE_CURRENT_GUAM_URL`             | Required    | Family     | `https://current.example.invalid`                | Ambros link, match the 302                                                                   |
| `VITE_ADMIN_URL`                    | Required    | Family     | `https://admin.example.invalid`                  | Ambros staff link                                                                            |
| `AMBROS_UPLOAD_ORIGIN`              | Required    | AWS        | `https://private-bucket.s3.region.amazonaws.com` | Ambros résumé uploads                                                                        |
| `VITE_DEMO_CONTENT`                 | Required    | Shimizu    | `false`                                          | Current excludes fixtures and demo controls                                                  |
| `VITE_CURRENT_REWARDS_MODE`         | Required    | Family     | `off`                                            | Current Events only. Use `external` for approved external links or `native` after acceptance |
| `VITE_CURRENT_REWARDS_EXTERNAL_URL` | Conditional | Family     | `https://rewards.example.invalid`                | Current, set for `off` and `external` to an approved different origin. Omit for `native`     |
| `VITE_CLERK_PUBLISHABLE_KEY`        | Required    | Clerk      | `<live-publishable-key>`                         | Admin sign-in and CSP. Must have the `pk_live_` prefix                                       |
| `VITE_AMBROS_SITE_URL`              | Optional    | Family     | `https://ambros.example.invalid`                 | Admin links to Ambros                                                                        |
| `VITE_CURRENT_SITE_URL`             | Optional    | Family     | `https://current.example.invalid`                | Admin links to Current                                                                       |
| `VITE_CURRENT_MEDIA_BASE_URL`       | Required    | AWS        | `https://media.example.invalid`                  | Admin older Rewards photos. Match Current media base                                         |
| `ADMIN_UPLOAD_ORIGIN`               | Required    | AWS        | `https://private-bucket.s3.region.amazonaws.com` | Admin photos and paper applications                                                          |
| `CONTEXT`                           | Automatic   | Netlify    | `production`                                     | Ambros indexing guard                                                                        |
| `URL`                               | Automatic   | Netlify    | `https://ambros.example.invalid`                 | Site URL checked for preview hosts when indexing                                             |
| `DEPLOY_PRIME_URL`                  | Automatic   | Netlify    | `<primary-url>`                                  | Primary deploy URL checked when indexing                                                     |
| `DEPLOY_URL`                        | Automatic   | Netlify    | `<deploy-url>`                                   | Unique deploy URL checked when indexing                                                      |
| `VITE_SITE_URL`                     | Optional    | Shimizu    | `unset`                                          | Additional indexability guard candidate                                                      |

### API runtime defaults

One web instance runs Puma and Solid Queue together. Keep the scheduler and workers enabled. Leave both database options off on the transaction pooler.

| Variable                       | Need      | Provider | Example          | Purpose                                                |
| ------------------------------ | --------- | -------- | ---------------- | ------------------------------------------------------ |
| `PORT`                         | Automatic | Render   | `10000`          | Puma listener                                          |
| `WEB_CONCURRENCY`              | Optional  | Shimizu  | `1`              | Single Puma process                                    |
| `RAILS_MAX_THREADS`            | Optional  | Shimizu  | `5`              | Puma threads and pool sizing                           |
| `RAILS_LOG_TO_STDOUT`          | Optional  | Shimizu  | `true`           | Matches preview. Production already logs to stdout     |
| `RAILS_LOG_LEVEL`              | Optional  | Shimizu  | `info`           | Rails verbosity                                        |
| `PIDFILE`                      | Optional  | Shimizu  | `unset`          | Puma PID path                                          |
| `BUNDLE_GEMFILE`               | Automatic | Shimizu  | `/rails/Gemfile` | Rails boot selects the Gemfile                         |
| `SOLID_QUEUE_IN_PUMA`          | Optional  | Shimizu  | `true`           | In-process queue and scheduler                         |
| `JOB_THREADS`                  | Optional  | Shimizu  | `2`              | General queue concurrency                              |
| `SOLID_QUEUE_DB_CONNECTIONS`   | Optional  | Shimizu  | `11`             | Extra pool capacity, defaults to job threads plus nine |
| `SOLID_QUEUE_SHUTDOWN_TIMEOUT` | Optional  | Shimizu  | `20`             | Seconds to drain jobs                                  |
| `DATABASE_PREPARED_STATEMENTS` | Optional  | Shimizu  | `false`          | Prepared queries, direct connections only              |
| `DATABASE_ADVISORY_LOCKS`      | Optional  | Shimizu  | `false`          | Session migration locks, direct connections only       |
| `PGHOST`                       | Optional  | Neon     | `unset`          | Host fallback when absent from database URL            |
| `PGPORT`                       | Optional  | Neon     | `5432`           | Postgres port fallback                                 |
| `PGUSER`                       | Optional  | Neon     | `unset`          | Database role fallback                                 |
| `PGPASSWORD`                   | Optional  | Neon     | `unset`          | Database password fallback                             |

### API rate limits

Shimizu owns these optional per-IP settings. Examples show the defaults in [Rack::Attack](../../api/config/initializers/rack_attack.rb). Use positive integers only.

| Variable                                    | Example | Purpose                                         |
| ------------------------------------------- | ------- | ----------------------------------------------- |
| `BASELINE_RATE_LIMIT_MAX`                   | 300     | General requests per five minutes               |
| `PUBLIC_READ_RATE_LIMIT_MAX`                | 1500    | Public reads per five minutes                   |
| `ADMIN_RATE_LIMIT_MAX`                      | 1500    | Admin requests per five minutes                 |
| `ADMIN_AUTH_FAILURE_LIMIT`                  | 30      | Failed admin authentication attempts per window |
| `ADMIN_AUTH_FAILURE_PERIOD_SECONDS`         | 300     | Admin failure window                            |
| `RESEND_WEBHOOK_RATE_LIMIT_MAX`             | 3000    | Email events per five minutes                   |
| `RESEND_WEBHOOK_FAILURE_LIMIT`              | 20      | Failed signatures per ten minutes               |
| `DEEP_HEALTH_RATE_LIMIT_MAX`                | 10      | Deep checks per hour                            |
| `OUTBOUND_CLICK_RATE_LIMIT_MAX`             | 60      | Outbound clicks per five minutes                |
| `UNSUBSCRIBE_INVALID_RATE_LIMIT_MAX`        | 20      | Invalid unsubscribes per ten minutes            |
| `UNSUBSCRIBE_GENUINE_RATE_LIMIT_MAX`        | 5000    | Valid unsubscribes per five minutes             |
| `EMAIL_CONFIRMATION_INVALID_RATE_LIMIT_MAX` | 20      | Invalid confirmations per ten minutes           |
| `INQUIRY_RATE_LIMIT_MAX`                    | 10      | Inquiries per window                            |
| `INQUIRY_RATE_LIMIT_PERIOD_SECONDS`         | 600     | Inquiry window                                  |
| `CAREERS_APPLY_RATE_LIMIT`                  | 5       | Job applications per window                     |
| `CAREERS_APPLY_RATE_PERIOD_SECONDS`         | 600     | Application window                              |
| `CAREERS_UPLOAD_TOKEN_RATE_LIMIT`           | 15      | Upload tokens per window                        |
| `CAREERS_UPLOAD_TOKEN_RATE_PERIOD_SECONDS`  | 600     | Upload window                                   |
| `CAREERS_UPLOAD_TOKENS_PER_IP_PER_DAY`      | 60      | Daily upload token requests across all jobs     |
| `NOTIFICATION_TEST_RATE_LIMIT`              | 5       | Test alerts per ten minutes                     |
| `INQUIRY_SEARCH_RATE_LIMIT`                 | 30      | Inquiry searches per minute                     |
| `APPLICATION_SEARCH_RATE_LIMIT`             | 30      | Application searches per minute                 |
| `MEMBER_LOOKUP_RATE_LIMIT`                  | 60      | Member lookups per ten minutes                  |
| `REWARDS_RATE_PERIOD_SECONDS`               | 600     | Shared Rewards window                           |
| `REWARDS_SIGNUP_RATE_LIMIT`                 | 5       | Signups per window                              |
| `REWARDS_OTP_RATE_LIMIT`                    | 5       | Code requests per window                        |
| `REWARDS_OTP_VERIFY_RATE_LIMIT`             | 10      | Verification attempts per window                |
| `REWARDS_TOKEN_REFRESH_RATE_LIMIT`          | 30      | Token refreshes per window                      |
| `REWARDS_CLAIM_RATE_LIMIT`                  | 20      | QR claims per window                            |
| `REWARDS_WRITE_RATE_LIMIT`                  | 30      | Other writes per window                         |
| `REWARDS_CODE_SENDS_PER_IP_PER_DAY`         | 30      | Daily code sends                                |
| `CLICKSEND_WEBHOOK_RATE_LIMIT`              | 120     | SMS reply webhook calls per five minutes        |
| `CLICKSEND_WEBHOOK_FAILURE_LIMIT`           | 20      | Wrong webhook tokens per ten minutes            |

### One-time inputs and settings to leave unset

These are optional. The notification migration can initialize work inboxes from family-provided addresses. After migration, manage them in admin. Pass CMS options only to the relevant one-off task and keep preview and test switches out of production.

| Variable                                  | Provider | Example                     | Purpose                                                                             |
| ----------------------------------------- | -------- | --------------------------- | ----------------------------------------------------------------------------------- |
| `INQUIRY_DEFAULT_ALERT_EMAIL`             | Family   | `desk@example.invalid`      | Default inquiry recipient                                                           |
| `INQUIRY_ALERT_EMAIL_SALES_ACCOUNTS`      | Family   | `sales@example.invalid`     | Sales inbox                                                                         |
| `INQUIRY_ALERT_EMAIL_EVENTS_ORDERS`       | Family   | `orders@example.invalid`    | Events and orders inbox                                                             |
| `INQUIRY_ALERT_EMAIL_MARKETING_COMMUNITY` | Family   | `community@example.invalid` | Marketing inbox                                                                     |
| `INQUIRY_ALERT_EMAIL_BRAND_PARTNERSHIPS`  | Family   | `brands@example.invalid`    | Partnerships inbox                                                                  |
| `INQUIRY_ALERT_EMAIL_ISLAND_DESK`         | Family   | `islands@example.invalid`   | Island desk inbox                                                                   |
| `CAREERS_HR_ALERT_EMAIL`                  | Family   | `hr@example.invalid`        | Application inbox                                                                   |
| `MODE`                                    | Shimizu  | `import`                    | Required for evergreen promotion task only                                          |
| `CMS_PROMOTE_KEY`                         | Shimizu  | `promotions/approved.json`  | Private evergreen object key                                                        |
| `CMS_PROMOTE_PATH`                        | Shimizu  | `/private/approved.json`    | Local evergreen file override                                                       |
| `CMS_SEED_BUNDLE_KEY`                     | Shimizu  | `bundles/content.json`      | Private CMS bundle key                                                              |
| `CMS_SEED_BUNDLE_PATH`                    | Shimizu  | `/private/content.json`     | Local CMS bundle override                                                           |
| `CMS_SEED_MEDIA_DIR`                      | Shimizu  | `/private/media`            | Source directory for media upload task                                              |
| `CMS_SEED_MEDIA_PREFIX`                   | Shimizu  | `media/`                    | Upload object prefix                                                                |
| `CONFIRM`                                 | Shimizu  | `unset`                     | Sample clearance confirmation, leave in dry run                                     |
| `GRANT_IDS`                               | Shimizu  | `unset`                     | Rollback ids for the staff review-access backfill                                   |
| `PLATFORM_MODE_ENFORCE`                   | Shimizu  | `unset`                     | Force production checks locally                                                     |
| `TURNSTILE_ENFORCE`                       | Shimizu  | `unset`                     | Force local verification. Production always enforces it                             |
| `TURNSTILE_ALLOW_MISSING_ACTION_UNTIL`    | Shimizu  | `unset`                     | Preview rollout only: ISO 8601 cutoff for action-less tokens; production ignores it |
| `EMAIL_SANDBOX_TO`                        | Shimizu  | `unset`                     | Preview sink                                                                        |
| `PREVIEW_SANDBOX_EMAIL`                   | Shimizu  | `unset`                     | Preview sink override                                                               |
| `SANDBOX_OTP_ALLOWLIST`                   | Shimizu  | `unset`                     | Preview demo phones                                                                 |
| `MEMBER_EMAIL_SIGNIN_ALLOWLIST`           | Shimizu  | `unset`                     | Sandbox member email recipients                                                     |
| `AMBROS_DEV_DATABASE`                     | Shimizu  | `unset`                     | Local development database name                                                     |
| `AMBROS_TEST_DATABASE`                    | Shimizu  | `unset`                     | Local test database name                                                            |
| `PATTERN`                                 | Shimizu  | `unset`                     | Preview QA account filter                                                           |
| `DAYS`                                    | Shimizu  | `unset`                     | Preview purge window                                                                |
| `PURGE_ALL`                               | Shimizu  | `unset`                     | Preview purge override                                                              |
| `AMBROS_PRERENDER_SITE_SETTINGS_FILE`     | Shimizu  | `unset`                     | Ambros test fixture override                                                        |
| `AMBROS_SITEMAP_SKIP_API`                 | Shimizu  | `unset`                     | Ambros offline sitemap test                                                         |
| `DEV`                                     | Vite     | `false`                     | Automatic development flag in Current                                               |
| `VITE_SHOW_SANDBOX_OTP`                   | Shimizu  | `unset`                     | Local Current demo only                                                             |
| `REPORT`                                  | Owner    | `/private/reconcile.csv`    | Fresh private path for a Rewards import or rollback                                 |
| `DRY_RUN`                                 | Owner    | `1`                         | Preview Rewards changes. Only 0 writes                                              |
| `APPLY_DELTAS`                            | Owner    | `unset`                     | Set to 1 for approved Rewards corrections only                                      |

## Check a change locally

Run `node scripts/check-production-env-doc.mjs` and `node scripts/check-netlify-ignore.mjs` from the repository root with full history. The first check scans literal source reads, known indirect helpers and template keys. Add a first-column variable row for new settings and extend the scanner for new computed names.

Validate the Blueprint locally with a saved copy of the [Render JSON Schema](https://render.com/schema/render.yaml.json), PyYAML and jsonschema. This checks structure without submitting the file or any values to the service.

```sh
python3 - /path/to/render.yaml.json <<'PY'
import json, sys, yaml
from jsonschema import Draft202012Validator
with open(sys.argv[1]) as schema, open("deploy/production/render.yaml") as blueprint:
    Draft202012Validator(json.load(schema)).validate(yaml.safe_load(blueprint))
PY
```
