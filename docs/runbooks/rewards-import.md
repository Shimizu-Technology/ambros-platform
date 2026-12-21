# Import Current Guam Rewards balances

This is an Owner-only Rake operation in the API. No upload route or admin screen is exposed. The legacy vendor layout below is synthetic. No production export has been verified. Rehearse with generated data only. Never put an export, report, credential or live mapping in Git, a ticket or a log.

## Make a rehearsal file

From the API directory, use a private working directory outside the checkout. The generator writes UTF-8 CSV to stdout. It accepts 1 to 80,000 rows, varies the area code after 100 numbers, and uses only reserved 555-01xx numbers and example.test addresses.

```sh
umask 077
work=$(mktemp -d)
bundle exec rake 'rewards:fixture[20000]' > "$work/demo.csv"
```

## Map the export

Copy [the sample YAML](../../api/config/rewards_import.yml) into the private directory. Keep the same stable `source` across all files and corrections from this program. Change the values under `columns` to the exact header names, in any order. Each mapped field uses a distinct header. Extra columns are ignored. Duplicate headers or missing required headers stop the run before the start audit.

The optional fields are `first_name`, `last_name`, `lifetime`, `joined`, `activity`, `attested_at`, `sms_text`, `email_text` and `expires_on`. Omit their mapping, set it to YAML `null` or leave out the CSV column. New members still require eligibility evidence. An affirmative choice still requires its exact wording. Use comma-separated UTF-8 with a header row, standard CSV quoting and optional BOM. If units, evidence or values differ, reconcile them before applying a mapping.

| Synthetic headers                          | Contract                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Member ID                                  | Stable opaque ID, 1–128 ASCII letters, digits, dots, underscores or hyphens. Start with a letter or digit. Preserve leading zeroes.                                                                                                                                                                                                  |
| First Name, Last Name                      | Optional values. Names are discarded.                                                                                                                                                                                                                                                                                                |
| Phone, Email                               | At least one. Use E.164 or a NANP number and a valid email when supplied.                                                                                                                                                                                                                                                            |
| Points, Lifetime Points                    | After conversion, whole numbers from 0 through 2147483647. Lifetime Points is optional. Only Points sets the opening credit.                                                                                                                                                                                                         |
| Joined, Last Activity                      | YYYY-MM-DD join date and optional activity timestamp. These and lifetime points are reference fields, never new account activity.                                                                                                                                                                                                    |
| Status                                     | Only `active` qualifies. Review other statuses separately.                                                                                                                                                                                                                                                                           |
| Eligibility Attested At                    | Required for new accounts. Evidence of the original 21+ self-attestation by date of birth, Guam residency and exclusion declarations at that instant. Never substitute the join date, assume eligibility or supply a birth date. If the export lacks proof, let the member complete Join first, then reconcile the verified account. |
| SMS Consent, Email Consent                 | Per channel, `yes`, `no` or blank. A blank flag and time leave local preferences alone.                                                                                                                                                                                                                                              |
| SMS Consent Time, Email Consent Time       | A yes requires the original timestamp and contact. A dated no records an opt-out. An undated no grants nothing and provides no dated event.                                                                                                                                                                                          |
| SMS Consent Wording, Email Consent Wording | For yes, supply the exact words presented, without personal data. Missing evidence rejects the row.                                                                                                                                                                                                                                  |
| Expires On                                 | Optional YYYY-MM-DD. Saved with the opening link for reference only.                                                                                                                                                                                                                                                                 |

Use ISO 8601 timestamps with an offset, such as `2024-01-01T12:00:00+10:00`. Future timestamps are rejected.

## Owner decisions before cutover

- Set `fractional_points` at the top level of the YAML. The default `reject` holds non-whole values. `floor` drops the fractional part and `round` rounds to the nearest whole point with halves up. The choice applies to Points and Lifetime Points. Compare previews and approve one policy before writing.
- Review `past_expiry` and `near_expiry` before deciding which balances to carry forward. These count positive balances on non-rejected rows with a reference date before today or from today through 30 days ahead, inclusive, on the Guam calendar. Neither category changes credit. Resolve conflicts separately. The importer never expires points or assigns tiers. Expiry belongs to Rewards settings and native Rewards has no tiers.

## Preview and apply

Verify the intended database and environment before each operation. On Render use `env VAR=value` before the command. Run from the API service directory. Each command reads a fresh Owner staff session token at a hidden terminal prompt or from protected standard input. Keep it out of command arguments, shell history and environment variables. The API verifies the Clerk signature and staff lane, checks the active all-scope Owner assignment and enforces the staff two-step setting.

```sh
env REPORT="$work/preview.csv" bundle exec rake "rewards:import[$work/demo.csv,config/rewards_import.yml]"
env DRY_RUN=0 REPORT="$work/applied.csv" bundle exec rake "rewards:import[$work/demo.csv]"
env DRY_RUN=1 APPLY_DELTAS=1 REPORT="$work/corrections-preview.csv" bundle exec rake "rewards:import[$work/demo.csv]"
env DRY_RUN=0 APPLY_DELTAS=1 REPORT="$work/corrected.csv" bundle exec rake "rewards:import[$work/demo.csv]"
```

1. Review the preview before using either write command. Only `DRY_RUN=0` writes to PostgreSQL. A preview logs the actor and run without inserting an audit row. After authentication, each report requires a fresh path outside the Rails application and any public directory. It is created with mode 0600. The CSV uses `member_id_hmac`, a stable keyed hash under a dedicated MARKETING_CONSENT_KEY subkey. Use the row number to find the original ID in the protected export.
2. Keep the file unchanged during both passes. The first pass checks valid, normalized rows for repeated IDs, phones, addresses and contacts resolving to one account. The second processes chunks of 250. The reader retains fingerprints and row numbers, with memory proportional to distinct keys.
3. Resolve conflicts outside the importer. It tries normalized phone first, then canonical email. Shared or contradictory matches, a different identity already linked, suspended accounts and unverified email-only matches to phone accounts are held. A `pending signup` conflict means a matching account has not verified its contact and has no import link. Have the member complete Join, then preview the row again. An existing import link still permits a pending member to reconcile on reruns. The importer never changes existing contact details. New members stay pending until they complete Join and verify their code. The import sends nothing.
4. The first link records dated choices through ConsentRecorder with source `legacy_import` and the existing MARKETING_CONSENT_KEY. Only the exact account contact qualifies. Existing suppression blocks opt-in. A newer or simultaneous event wins. A later verified Join with unchecked boxes also blocks an older opt-in. A later email confirmation without consent blocks a legacy email opt-in even when the phone was verified earlier. Reruns adjust points only. A pending imported member can Join by phone or the matching imported email. Only a successful OTP applies the encrypted choices attached to that challenge. Omission keeps the existing address. A replacement stays unverified. Each channel with a contact gets a fresh signup event, including unchecked boxes. Ordinary marketing eligibility checks still apply.
5. Write runs record the Owner and run in the Activity log at start and at completion or failure, including partial totals on failure. Each accepted row commits separately. If interrupted, keep the partial report, preview the same file again and resume with a fresh report. The unique source and member ID pair survives even a zero balance. Each new link uses the run UUID as its opening batch. A retry may create a second batch for remaining rows. Keep every batch ID.

## Reconcile and reverse

Compare stdout JSON with the CSV. Check reasons, conflicts, rejected rows and pending deltas individually. `input_points` includes in-range converted balances even on held rows. Overflow contributes nothing. `delta` compares the input to the member's net imported points. `credit` is the signed change proposed or posted. `imported_after` is the actual net migration credit. `ledger_after` includes regular activity too. Previews show unchanged ledger totals. Review every nonzero `difference` after apply. The summary counts `mismatched_rows` and adds their unsigned gaps in `abs_difference` so opposing discrepancies cannot hide each other.

Opening credits use `legacy_opening_balance`. Changed balances remain pending until explicitly approved with `APPLY_DELTAS=1`. Corrections post `legacy_adjustment` in the **original** opening batch. Regular earnings and spending never determine a correction. No points expiry is added. Missed-pickup behavior stays unchanged.

Use the applied report's `batch_id` for each batch to reverse. Review the first report before running the second command.

```sh
env DRY_RUN=1 REPORT="$work/reverse-preview.csv" bundle exec rake "rewards:rollback[$batch_id]"
env DRY_RUN=0 REPORT="$work/reversed.csv" bundle exec rake "rewards:rollback[$batch_id]"
```

Rollback posts a `legacy_reversal` for the remaining imported amount including corrections. It retains accounts, consent history and normal ledger activity. `active_since` flags later verification, session creation or refresh, or other ledger activity. Insufficient funds hold the member for review on reversal or correction. A reversed identity cannot be credited again by replaying the export. Securely remove private files after reconciliation under the applicable retention policy.

The schema expansion uses short lock timeouts and validates checks in a separate transaction. A lock timeout aborts that migration. Retry after contention clears. Schema downgrade is for an unused import only. After posting, retain the append-only history and use the rollback task.
