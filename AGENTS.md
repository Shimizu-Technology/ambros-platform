# Repository Guidelines — `ambros-platform`

1. **Public repo hygiene:** Never commit secrets, third-party brand media/photography, real personal names/emails/phone numbers, real résumés, or QA screenshots. Use synthetic fixtures in `db/seeds.rb`.
2. **Brand fidelity:** `apps/ambros` follows Ambros Inc.'s high-contrast crimson (`#E22526`), matte charcoal (`#121212`), crisp white (`#FFFFFF`), and warm stone (`#F6F5F2`) identity. `apps/current` follows Current Guam's bright white (`#FFFFFF`), sunlit `#F7F8F8`, island teal (`#27CCC0`), and charcoal (`#161616`) mobile-first app identity.
3. **21+ & Tobacco compliance:** Regulated alcohol and tobacco routes enforce full DOB (`MM / DD / YYYY`) gating via `packages/age-gate`. Tobacco stays corporate-names-only plain text on Ambros and is blocked at the database layer from promotions, QR batches, and rewards.
4. **Auth & PII isolation:** Staff accounts (`staff_users`, Clerk) and consumer rewards accounts (`consumer_accounts`, OTP) are strictly separate lanes. All PII columns use Rails Active Record Encryption. Applicant documents live exclusively in isolated private object storage.
5. **Standards & QA:** Follow Shimizu `UI-01`–`UI-08`, `UX-01`–`UX-05`, `AUTH-01`–`AUTH-06`, and `QA-01`–`QA-05` standards.
