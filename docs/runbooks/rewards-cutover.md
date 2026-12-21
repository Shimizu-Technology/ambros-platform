# Move Current Guam Rewards members

The release lead runs the switch. The Owner approves the frozen balances and signs in with two-step verification for imports. The store owner approves pickup rules. Keep one writable points ledger at a time. Use Guam time for every deadline.

**Stop on one unexplained member or one point.** Keep the current loyalty provider frozen until the Owner accepts the native ledger or authorizes a return. Record the release revision, last good deploy IDs, previous settings, recovery point, operator, times and totals privately. Keep files, credentials, raw links and individual results out of logs, tickets and Git.

## 1. Announce and freeze

Before scheduling, record the exact campaign, freeze and export controls from the current loyalty provider in the private operator sheet. The provider's screens and live export have not been verified. If the provider cannot freeze every writer, postpone. Complete [SMS sender registration](sms-sender-registration.md) and test inbound replies. R3 sends sign-in codes and handles keywords. It has no bulk notice sender.

In the current loyalty provider's campaign console, schedule these notices through the approved email and SMS channels. Replace the brackets, send test copies to the approved test audience and check the link and local times. Filter each audience separately for documented permission and current suppressions. Skip unknown choices. Keep unsubscribe and inbound reply processing live throughout.

**Email subject** — Your Current Guam Rewards points are moving

> We’ll pause earning and spending from [start] to [end] Guam time while we move your points. Keep your printed codes. After we reopen, visit [Current Guam link] and choose Join with the same phone or email to verify your account. Already verified here? Choose Sign in. If your balance looks wrong, contact [support]. We’ll never ask you to share your sign-in code. [Unsubscribe link]

**SMS**

> Current Guam Rewards pauses [start]–[end] Guam time. Keep your codes. Afterward, verify your account at [link]. Help [support]. Reply STOP to opt out.

Verify send and suppression counts. Carry late opt-outs forward before enabling any campaigns. Confirm the sender's suppression list and native choices agree. STOP on the native sender blocks all texts including codes. START restores codes only. Keep email unsubscribe links working. If suppressions cannot be transferred, keep sending disabled on that channel until reconciled.

At the cutoff, pause enrollments, earning, claims, spending, scheduled adjustments and staff writes in the current loyalty provider. Drain queued transactions. Pause native campaigns and desk adjustments. In Render → API → Environment confirm `CURRENT_REWARDS_API_ENABLED=false`. Check the closed probe in step 6. Take two activity snapshots after queues settle and verify identical last transaction IDs, member counts and balances.

**Back out** by cancelling unsent notices, confirming native writes are closed and resuming the previous controls. Send corrected times to eligible recipients. Sent notices cannot be recalled.

## 2. Export the frozen ledger

Use the approved full member CSV export in the current loyalty provider. Separately save the transaction cutoff, unresolved pickups, eligible unused printed codes, prior claims and channel suppressions. Get independent active-member and spendable-point totals from the provider report. Put ineligible rows and balances on an Owner-approved exception list. Reconcile that list plus the import population to the full export.

In the selected API service shell, from the Rails root, run the following before handling data. Repeat `check_target` before **each** task and compare the private output with the approved host, database and mode. Stop on any mismatch.

```sh
umask 077
work=$(mktemp -d)
check_target() {
  bundle exec rails runner 'c = ActiveRecord::Base.connection_db_config.configuration_hash; p [PlatformMode.current, c[:host], c[:port], c[:database]]' &&
    bundle exec rails platform:verify_mode
}
check_target
cp config/rewards_import.yml "$work/map.yml"
```

Transfer the approved UTF-8 CSV privately to `$work/members.csv`. Edit `$work/map.yml` with the [R1 field contract](rewards-import.md#map-the-export). Keep the same source ID for every pass. Map unique headers for stable member ID, status, phone and email (at least one populated), available points and both channels' choices and timestamps. Preserve leading zeroes. For new accounts require dated evidence of the original age, residency and exclusion attestations. For each yes require exact consent wording and time. Never import birth dates or infer consent. Review optional lifetime points, join date, activity and expiration separately. Approve rounding and expiry policy before proceeding.

**Check** file integrity against the source checksum and compare the eligible count and converted points with the independent report. **Back out** by quarantining the bad export, discarding the working copy and exporting again while frozen. Use step 1 to abandon before writes.

## 3. Reconcile and import

Use a fresh Owner token at each hidden prompt. Use fresh report paths on retries. Leave corrections off.

```sh
check_target
env DRY_RUN=1 APPLY_DELTAS=0 REPORT="$work/plan.csv" bundle exec rake "rewards:import[$work/members.csv,$work/map.yml]"
```

Compare stdout JSON and the private CSV. Require `new_members + matched` to equal the eligible count and `input_points` to equal the approved total. Require zero conflicts, rejects (`rejected`), pending deltas and unapproved expiry exceptions. For every row require `imported_before + credit = input_points`. Preview leaves balances unchanged, so its reported differences can be nonzero. Resolve every discrepancy and repeat before writing.

Review the dry run’s `unsupported_phone_only` count and the CSV `warning` column. These members have no email and their phone prefix falls outside `OTP_PHONE_COUNTRY_CODES`. They cannot receive a sign-in code at the exported contact. The warning leaves points unchanged. Confirm a supported sign-in route for each member before writing.

With Owner approval, use the identical file and map.

```sh
check_target
env DRY_RUN=0 APPLY_DELTAS=0 REPORT="$work/applied.csv" bundle exec rake "rewards:import[$work/members.csv,$work/map.yml]"
```

Repeat the count checks. Require actual credit equal to planned credit, `imported_after = input_points`, and both `mismatched_rows` and `abs_difference` zero. Compare individual rows too. Ordinary earnings are included in `ledger_after`. Save all batch IDs and check Admin → Activity log for start and completion. A repeat preview must propose zero credit. An interrupted run may have committed rows. Preserve the partial report, preview the same input and reconcile all batches before resuming.

**Back out before member activity** by closing the API and running the following for each affected batch, newest first. Set `batch_id` to the applied report's UUID. Review the preview before the write. Stop for any conflict, insufficient balance or nonzero `active_since`.

```sh
check_target
env DRY_RUN=1 REPORT="$work/plan-$batch_id.csv" bundle exec rake "rewards:rollback[$batch_id]"
# Continue only after Owner review.
check_target
env DRY_RUN=0 REPORT="$work/reversed-$batch_id.csv" bundle exec rake "rewards:rollback[$batch_id]"
```

Verify zero remaining imported points, matching reversal totals and completed audit records. Accounts, consent and unrelated activity remain. **Reversal is permanent for the imported identity.** Replaying the file cannot credit it again. Prefer resuming a correct partial import.

## 4. Load eligible printed codes

Review [the shared patterns](../../api/config/legacy_reward_patterns.json) against actual origins, path, case and code shape before release. The checked-in examples are synthetic. Stop if they do not match. Deploy reviewed patterns together on Rails and Current. Exclude spent codes and hold any per-member batch whose earlier uses cannot be enforced. Resolve outstanding pickups separately to avoid a second payout.

Follow the [printed-code CSV contract](../../api/README.md#import-and-void) for `code,batch_id,points,valid_from,valid_until,use_policy`. Keep the complete encoded JSON request under 2 MiB. Split large files with headers and preserve batch terms. In an authenticated Owner API client with request logging disabled, send the following to the selected API. Supply the private CSV as a JSON-escaped string.

```http
POST /api/v1/admin/legacy_reward_imports
Content-Type: application/json

{"dry_run":true,"csv":"<CSV including header>"}
```

Match `batches` and `new_codes + unchanged + rekeyed` to the manifest. Investigate unexpected existing codes. Repeat with boolean `false`, check Admin → Activity log and repeat the preview for zero new codes. There is no separate enable flag. Eligible batches become claimable inside their validity window when the API opens.

**Back out** by keeping claims closed. To withdraw a bad batch permanently, with Owner approval send `POST /api/v1/admin/legacy_reward_batches/:reference/void` using the batch reference. Verify 204 and the audit entry. Reimport cannot undo a void. Existing credits remain.

## 5. Confirm store visits

At rehearsal have the store owner choose **Missed visits** and **Same-day booking** in Admin → Rewards shop → Rules → Store visits. Record previous and approved values. Leave defaults unless approved otherwise. Members book from tomorrow through 21 days ahead in two-hour windows with no extra cutoff. A no-show returns points, as does expiry seven days after the window. Hold keeps points spent until staff rebook or return them. Staff can rebook today even when members cannot.

Choose **Save visit rules**, reload and verify the summary. Check each store's hours, capacity and closures under **Pickup stores**. Compare the first and last bookable dates with the app in Guam time. **Back out** by saving the recorded rules again and reviewing existing bookings individually at Pickup desk.

## 6. Open the API and publish Current Guam

In the API shell, with no credentials, run this probe before and after changing the switch.

```sh
curl -si "${API_PUBLIC_URL%/}/api/v1/rewards/me"
```

Expect 503 with `rewards_closed` before opening. Confirm staff reporting still works. Check approved sender credentials, `OTP_DELIVERY_MODE=sms`, `SMS_SIGN_IN_ENABLED=1` and live email readiness in production. Obtain the Owner's go-ahead.

1. Render → API → Environment → set `CURRENT_REWARDS_API_ENABLED=true` and deploy the approved revision. Keep the production Blueprint aligned at the next sync. Only exact `true` opens production, including production Rails without a platform override. Preview, development and test close only on exact `false`. Verify the unauthenticated probe now gives 401 with `missing_consumer_token`.
2. Set `VITE_CURRENT_REWARDS_MODE = "native"` in [Current's production TOML](../../deploy/production/current/netlify.toml) through a reviewed release change. Remove `VITE_CURRENT_REWARDS_EXTERNAL_URL` from the TOML and any Netlify override. Save its approved value privately for rollback. Prepare it ahead of time. TOML overrides the dashboard. Publish the approved revision on the **Current Guam** Netlify site. This mode change needs only Current, at **15 shared credits per production deploy**. Verify the deploy ID, native tabs and a fresh load of `/join`. Never loop deploys. The existing preview site is `current-guam-shimizu-preview`, separate from the new production site. Integration PRs publish neither.

**Back out** by setting the API switch to `false`, deploying and checking 503 first. In Netlify → Current Guam → Deploys publish the last good closed deploy. Revert the mode in source and restore the previous `VITE_CURRENT_REWARDS_EXTERNAL_URL` in its original settings before the next release. Verify the handoff destination. Closing blocks session use and refresh, without revoking existing sessions or stopping queued jobs. Check queues separately.

## 7. Verify links

No DNS change is needed if the approved hosts already serve the app and API. Check `CURRENT_GUAM_APP_URL`, `REWARD_QR_SHORT_LINK_BASE_URL` and the exact allowed origin. Run `curl -si "${API_PUBLIC_URL%/}/s/SAMPLE"` and expect 303 to Current's `/scan#code=SAMPLE` with no-store and no-referrer. This redirect never looks up a code. Claims of both formats require the open API.

If an old printed host must move, save its current DNS, TTL and routing first. In the approved host's DNS console point only the authorized hostname to the verified Current custom domain target after certificate and route checks. Verify a synthetic old path returns the app shell with 200 and the code disappears from the address bar. Exclude code paths from analytics and log exports. Never forward codes to an unapproved host. **Back out** by restoring the saved records and routes, then checking resolution and TLS after the TTL. Keep claims closed during propagation.

## 8. Smoke test and decide

Use designated, approved test accounts and inventory. Record only masked references, timestamps and balance changes. Stop at the first unexpected result and close the API.

| Action                                                                                | Expected result                                                                              | Recovery                                                                                      |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Current → Join with a new eligible contact, then Join with a pending imported contact | Verify the code, check preferences and see the correct opening balance exactly once          | Stop further joins. Review duplicate identities in Admin → Members. Preserve consent history. |
| Sign out, Sign in by phone and separately by verified email, then reload              | Each code works once and refresh preserves the right account                                 | Sign out before closing if possible. Check delivery and session history.                      |
| Scan a native card and type a legacy code, then repeat each                           | Each earns its configured points once. Replay or duplicate adds zero                         | Isolate bad batches and reconcile credits in Members.                                         |
| Rewards → Shop → select merchandise and redeem                                        | Price and available stock match. Confirm only once with the pickup below                     | Cancel the test redemption before the window and verify stock and points return.              |
| Choose store, date and time, then check Admin → Pickup desk                           | One confirmation, one deduction, correct Guam window. Reschedule and verify the same booking | Cancel or have staff rebook. Verify both views and the ledger.                                |

**Point of no return for a simple switchback** is the first native member verification, session or ledger activity after import. Treat opening the API as this boundary because direct clients can act immediately. After it, close both sides to writes, preserve audit and claim history, reconcile every new earn, spend, consent change, booking and cancellation against the frozen snapshot, and get Owner approval for compensating entries before reopening either system. Never restore a stale snapshot over newer transactions. Keep the previous system read-only after acceptance. Retain or securely dispose of private files under the approved retention policy.

## Preview rehearsal after release

- [ ] Confirm the preview revision, marker, private sandbox inbox and both sandbox delivery modes. Use only fictional contacts and synthetic files. Never upload a production export, use live messaging or change production DNS. Record existing preview settings.
- [ ] Repeat step 2 setup in preview. Run `check_target`, then `bundle exec rake 'rewards:fixture[10]' > "$work/members.csv"`. Use fresh synthetic identities and source for an isolated first pass. Reserve a generated 555-01xx phone on the sandbox allowlist for Join and a separate allowlisted test inbox for email. Read codes in the sandbox sink.
- [ ] Preview the notices without sending. Simulate freeze, opt-outs and an excluded row. Inject a duplicate into a disposable copy and verify the stop rule. Use the clean file for step 3. Expect 10 rows, 45 points, zero gaps and zero new credit on rerun.
- [ ] Rehearse reversal on a separate unused synthetic batch before activity. Use distinct IDs and contacts for the smoke cohort. Never reuse reversed identities.
- [ ] Import a fresh synthetic printed batch using step 4. Rehearse void on a spare batch. Record the store owner's hold and same-day choices and test step 5.
- [ ] With the lead coordinating shared preview access, test closed 503, calm app copy, unaffected staff reporting and the short link. Restore the open preview default. Confirm native mode in the existing build. If a build change is necessary, use the preview site's build settings and the approved release process.
- [ ] Run steps 7–8 on preview hosts, including duplicate scans and cancellation. Compare member and staff balances. Restore preview rules and flags, account for all test bookings and record defects, timings, totals and the go/no-go decision privately.
