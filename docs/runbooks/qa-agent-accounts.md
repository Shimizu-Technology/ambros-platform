# QA agent accounts

> **Privacy rule:** This repository is public. Never put a QA agent email address, the email pattern, staff or Clerk user IDs, passwords, authenticator secrets or recovery codes in Git, PRs or chat.

## What they are

QA agent accounts are staff logins on the **preview** admin owned by our testing agents, not by a person. They were approved in December 2026. They let an agent sign in to the preview admin and test real screens without needing a person's phone for the second sign-in step.

Every QA agent login shares one email pattern that only the operator knows. The pattern always contains `+qa-`, and the mailbox behind it is one the operator can read. The guard below uses the pattern to find all of them.

## The rules

- **Preview only.** QA agent logins exist only while the admin runs in preview. They never exist on a production instance.
- **One custom role, "QA demo".** It holds `manage` on the Ambros site content the demo walks through (announcements at minimum) and `view` on the activity log (`admin.audit_logs`). Nothing else.
- **No Owner, ever.** Owner also covers staff, roles and the two-step sign-in switch, so a QA login never manages people or roles.
- **No sensitive permission except viewing the activity log.** No members, points, member accounts, campaigns or approvals, QR batches, applicants, or legal and compliance settings, at any level or scope.
- **Authenticator app for the second step.** Each login signs in with a password and an authenticator app code, not a text message.
- **Secrets stay in the operator Mac's Keychain.** Passwords and authenticator secrets live only there. They never go in a file, a repository, a ticket or a chat.
- **Added through the normal staff path.** An Owner invites the login from **Staff & roles** and gives it the QA demo role, so the invite and role change are in the activity log.

## Check them with the guard

The guard is read-only. It writes nothing, records no activity log entries and sends no email. It prints one line per matching login with its staff ID, role names, whether it is active and the sensitive permissions it holds, then a count line, and never the email address.

From the API shell (the Render shell or a one-off job on the preview API service), pass the pattern at run time:

```bash
bin/rails 'qa_agents:verify[<pattern>]'
# or
PATTERN='<pattern>' bin/rails qa_agents:verify
```

The pattern works like SQL `LIKE`: `%` matches any run of characters and `_` one character, ignoring case. Staff emails are encrypted, so the guard compares the pattern against each staff login in memory.

The last line is `QA_AGENTS_OK=yes` when every automated check below passes. It does not prove every rule above: the role's non-sensitive permissions, the authenticator setup and where the secrets are stored are operator checks (see **Operator checks**). Otherwise the guard prints one `FAIL` line per problem, then `QA_AGENTS_OK=no`, and exits with a non-zero status. It fails when:

- the pattern is blank or does not contain `+qa-` (so `%` alone can't check every login);
- the pattern matches no staff logins (so a typo can't pass);
- the platform is not preview (`PLATFORM_MODE` or the database's `platform_runtime_markers` row says anything else);
- a matching login holds Owner, even if it is deactivated;
- a matching login holds any sensitive permission other than `admin.audit_logs` at `view`, whatever the assignment's scope and even if it is deactivated.

Run it after creating or changing a QA agent login or the QA demo role, and before an agent test run on the preview admin.

## Switch them all off at once

The admin and Clerk are separate systems. Turn off the admin side first: it takes effect on the next request.

1. **Admin:** sign in as an Owner, open **Staff & roles**, and choose **Deactivate** for each QA agent login. The API refuses a deactivated login on its next request, even with a Clerk session that is still open.
2. **Clerk:** in the Clerk dashboard for the instance the preview admin uses, remove each QA agent user's authenticator app (two-step sign-in). To retire a login for good instead, delete the Clerk user; a deleted user can't be turned back on, so a new login would be set up from scratch.
3. Run the guard again. Deactivated logins still appear, with `active=no`.

To turn one back on later (only if its Clerk user wasn't deleted), reactivate it in **Staff & roles**, enroll a new authenticator secret in Clerk, and store the new secret in the operator Mac's Keychain.

## Operator checks

The guard checks Owner and sensitive permissions only. After creating or changing a QA agent login, also confirm by hand:

- the QA demo role holds only the permissions listed under the rules above, nothing more, including non-sensitive ones;
- the login signs in with an authenticator app, not text messages;
- its password, authenticator secret and backup codes are only in the operator Mac's Keychain.

## Before a Clerk instance move or a production instance

The preview admin uses a Clerk production instance today (D-19 in the production cutover audit). Before this Clerk instance moves to production, or a production instance starts:

1. **Admin:** deactivate every QA agent login in **Staff & roles** on preview.
2. **Clerk:** **delete** every QA agent user from the Clerk instance. Removing only the authenticator app would leave a password-only account behind. Remove their password, authenticator secret and backup codes from the operator Mac's Keychain.
3. Run `qa_agents:verify` on preview and confirm every matching line shows `active=no` (`matches=N active=0`).
4. When a production database starts, confirm it has no QA agent staff logins and no QA demo role. The guard never passes outside preview, but it still scans: run it there and expect exactly two `FAIL` lines, `platform is not preview` and `pattern matches no staff logins`, with no staff lines. Check **Staff & roles** for a QA demo role.
