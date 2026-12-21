# SMS sender registration (Current Guam sign-in codes)

> **Privacy rule:** This repository is public. Never put account logins, API keys, the inbound token, the business's tax ID, real phone numbers or people's names in Git, PRs or chat. Real values go only into the ClickSend dashboard and the API's environment settings.

## Where things stand

Current Guam members sign in with a one-time code sent by text or by email. Email codes already work. The code that texts sign-in codes through ClickSend is in the API, but it stays **off** until the sender registration below is approved and `SMS_SIGN_IN_ENABLED` is turned on.

While texting is off, asking for a code by phone answers "We can't text codes right now. Use your email instead", and email sign-in keeps working. Nothing else changes.

## 1. Choose how to register: toll-free or 10DLC

US carriers block business texts from numbers that aren't registered. There are two ways to register. Either works for sign-in codes; you only need one.

|                      | Toll-free number (verified)                    | 10DLC (local 10-digit number)                                                                     |
| -------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| What gets registered | One toll-free number, with a verification form | A **brand** (the business) and a **campaign** (what the texts are for) with The Campaign Registry |
| Typical wait         | About 1 to 3 weeks for verification            | Brand: minutes to a few days. Campaign vetting: about 1 to 3 weeks                                |
| Fees                 | The number's monthly fee                       | Brand and campaign fees (one-time and monthly), plus the number                                   |
| Good fit             | Low volume, one sender, simplest paperwork     | Higher volume, or a local-looking number                                                          |

**Recommendation:** start with a **verified toll-free number**. It's the least paperwork for a small, single-brand sender and handles sign-in codes and occasional offers. Move to 10DLC later if volume grows.

Waits vary. Start the registration at least three weeks before the date Rewards needs texted codes, and keep email sign-in as the fallback until approval arrives.

### What the business must supply

Both routes ask for roughly the same facts. Collect them before you start:

- The business's **legal name**, exactly as on its tax registration, and any trade name ("Current Guam").
- Its **federal tax ID (EIN)** and business type (for example, private company).
- **Business address**, **website** (the Current Guam site), and a **support email** for the program.
- A **contact person** at the business with a work email and phone. (This is a person's details: enter them in the ClickSend form only.)
- **Use case:** "Account sign-in codes (two-factor / one-time passcodes) for the Current Guam Rewards app, and marketing texts only to members who opt in."
- **Estimated monthly volume:** sign-in codes plus any offers. A few hundred to a few thousand a month is a reasonable first estimate.
- **Opt-in description and proof** (see section 2), including the URL of the page where members enter their number, and a screenshot of it.
- **Sample messages** (section 2).
- Links to the **privacy policy** and **terms** on the Current Guam site. The privacy policy must say mobile numbers and opt-in data are not sold or shared with third parties for marketing.

Register in the **business's** name, not in Shimizu Technology's name or a person's name.

## 2. Messages, opt-in and keyword texts

Use these exact texts in the registration form. They match what the API sends.

**Sign-in code (sample message 1):**

> Your Current Guam Rewards sign-in code is 123456. It expires in 10 minutes. Don't share it.

**Signup code (sample message 2):**

> Your Current Guam Rewards signup code is 123456. It expires in 10 minutes. Don't share it.

**How members opt in to sign-in codes:** a member types their mobile number on the Current Guam Rewards Join or Sign-in screen and taps the button to get a code. One code is sent per request. Nothing is texted unless the person just asked for a code.

**How members opt in to offers by text:** a separate checkbox on the Join form (and in Rewards settings), unchecked by default, with the consent wording the app shows. The app records the wording version, the time and the number for every opt-in.

**HELP reply** (the support contact comes from the Legal pages screen in the admin):

> Current Guam Rewards: sign-in codes, and offers if you opted in. Help: &lt;support contact&gt;. Msg&data rates may apply. Reply STOP to opt out.

With the default support email this fits one 160-character text. A long support contact (an email and a phone) can make it two.

**STOP reply:**

> Current Guam Rewards: You have been unsubscribed and will get no more texts from us. Reply START to get sign-in codes again.

**START reply:**

> Current Guam Rewards: sign-in codes by text are back on. Offers by text stay off unless you turn them on in the app. Reply STOP to opt out.

### What each keyword does

- **STOP** (also STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, OPT OUT, REVOKE, in any case, as the first word): a full opt-out from every text we send, as toll-free and carrier STOP handling treats it.
  - No text goes to that number again, **sign-in codes included**, until it texts START. Asking for a code with that number answers "This number replied STOP to our texts, so we can't text it. Text START to our number first, or use your email instead." The member can't turn offers by text back on in the app either until the number texts START.
  - The STOP, HELP and START replies always go out, even past the daily cap or with `OTP_PHONE_COUNTRY_CODES` narrowed: carriers require them.
  - Also records an SMS marketing opt-out in the consent record (`consent_events`, source "Texted a reply word") and turns off the member's "offers by text" setting. A number with no Rewards account is opted out too.
  - Adds an entry to the admin Activity log and sends the STOP reply above, once.
- **HELP** (or INFO): replies with the help text above. Changes nothing. HELP gets an answer even after STOP.
- **START** (or UNSTOP): turns **sign-in codes** back on for that number, adds an Activity log entry and sends the START reply above. It **never** turns offers back on. Offers come back only when the member turns them on in the app, where the consent wording is shown and recorded; a texted START carries no wording we could prove the member agreed to.
- Anything else: ignored.

### Why codes stop after STOP

Toll-free and carrier STOP handling blocks every text from our number to a number that replied STOP, sign-in codes included. Sending a code anyway would fail, so the app refuses it up front and tells the member how to get in: email sign-in, or text START. Members who sign in only by phone need to text START before they can get a code again.

## 3. Guam numbers

Guam numbers are part of the North American plan: `+1 671` followed by seven digits. The app accepts any `+1` mobile number by default (`OTP_PHONE_COUNTRY_CODES`), so Guam and mainland US numbers both work, and refuses every other country before anything is sent.

Before go-live:

- Check ClickSend's pricing page for **Guam**. Some providers price Guam separately from the mainland US.
- Send a test code to a handset on **each Guam mobile carrier** and to a mainland US number, and confirm each one arrives.
- Registration still matters for Guam: members who keep a mainland number are reached through US carriers, which enforce it.

## 4. ClickSend account setup

Menu names in the ClickSend dashboard may differ slightly from these.

1. **Create the account in the business's name**, using a business mailbox (not a personal address). Turn on two-step sign-in for it.
2. **Add billing** and set a low spending limit or turn off unlimited auto top-up. The API also has its own daily cap (`SMS_DAILY_SEND_CAP`).
3. **Buy the number**: a dedicated toll-free number (or a 10DLC number if you chose that route).
4. **Submit the registration** from the dashboard (toll-free verification, or 10DLC brand then campaign) with the facts and texts from sections 1 and 2.
5. **Create an API key** for the Current Guam API. Note the API username and key; they go into the API's environment, never into a file or chat.
6. **Generate the inbound token**: a random string of at least 32 characters (for example `openssl rand -hex 32`). It goes into the API's environment as `CLICKSEND_INBOUND_TOKEN`.
7. **Add an inbound SMS rule** on the number with the action "URL" (forward to a webhook) and this address:
   `https://<production API host>/api/v1/webhooks/clicksend/inbound?token=<the inbound token>`
   ClickSend doesn't sign these requests, so the token in the address is what proves they come from ClickSend. Keep it secret, and change it here and in the API together if it leaks.
8. **Check ClickSend's own keyword handling.** If ClickSend sends its own STOP/HELP auto-replies, either turn those off or set `SMS_KEYWORD_REPLIES_ENABLED=0` in the API, so members don't get two replies. Our opt-out is recorded either way.
9. **Wait for approval.** Don't turn on sign-in texts before it arrives; unregistered texts are blocked or filtered.

## 5. API environment settings

Set these on the **production API** service. Leave `SMS_SIGN_IN_ENABLED` unset until approval and testing are done.

| Variable                            | Required                          | What it does                                                                                                                                                                     |
| ----------------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OTP_DELIVERY_MODE`                 | Yes (already `sms` in production) | Phone codes go by text.                                                                                                                                                          |
| `SMS_SIGN_IN_ENABLED`               | To go live                        | `1` turns texting on. Unset or `0`: phone codes answer 503 and point to email.                                                                                                   |
| `SMS_PROVIDER`                      | No                                | `clicksend` (default). `test` only works in development and specs.                                                                                                               |
| `CLICKSEND_USERNAME`                | Yes, with texting on              | ClickSend API username. Secret.                                                                                                                                                  |
| `CLICKSEND_API_KEY`                 | Yes, with texting on              | ClickSend API key. Secret.                                                                                                                                                       |
| `CLICKSEND_SENDER_ID`               | No                                | The registered number to send from, in `+1…` form. Blank uses the account's dedicated number.                                                                                    |
| `CLICKSEND_INBOUND_TOKEN`           | Yes, for STOP/HELP                | At least 32 random characters; the same value as in the inbound rule's address. Unset or short: the webhook refuses everything (503). Secret.                                    |
| `SMS_DAILY_SEND_CAP`                | No                                | Cost guard: at most this many texts (codes and replies) in any 24 hours. Default 300. Past it, phone codes answer 503 and point to email.                                        |
| `SMS_KEYWORD_REPLIES_ENABLED`       | No                                | Default on. `0` stops our HELP/STOP/START replies (when ClickSend's own replies are on).                                                                                         |
| `OTP_PHONE_COUNTRY_CODES`           | No                                | Calling codes that may get codes, without the plus, separated by spaces or commas. Default `1` (US, Guam and the rest of the North American plan). `1671` would allow only Guam. |
| `OTP_PHONE_DAILY_SEND_LIMIT`        | No                                | Codes one number may ask for in 24 hours while texting. Default 10, at most 50. (The 15-minute limit of 3 always applies.)                                                       |
| `REWARDS_CODE_SENDS_PER_IP_PER_DAY` | No (existing)                     | Codes asked for from one connection in a day, phone and email together. Default 30.                                                                                              |
| `REWARDS_OTP_RATE_LIMIT`            | No (existing)                     | Code requests from one connection per 10 minutes. Default 5.                                                                                                                     |
| `CLICKSEND_WEBHOOK_RATE_LIMIT`      | No                                | Inbound webhook calls from one IP per 5 minutes. Default 120.                                                                                                                    |
| `CLICKSEND_WEBHOOK_FAILURE_LIMIT`   | No                                | Wrong-token webhook calls from one IP per 10 minutes before they get 429. Default 20.                                                                                            |

## 6. Go live

1. Confirm the registration is approved in the ClickSend dashboard.
2. Set the variables in section 5, with `SMS_SIGN_IN_ENABLED=1`, and redeploy the API.
3. From a staff handset, sign in to Current Guam by phone. Check the code arrives within a minute and works.
4. Text **HELP** to the number: check the reply names the support contact. Text **STOP**: check the reply, that the member's "offers by text" setting is now off, and that asking for a code by phone now says to use email or text START. Text **START**: check the reply, that a code by phone works again, and that "offers by text" is still off.
5. Repeat step 3 on a handset from each Guam carrier.

**To turn texting off again:** set `SMS_SIGN_IN_ENABLED=0` (or remove it) and redeploy. Phone sign-in answers 503 and points to email; nothing else changes.

## What the API keeps

- `sms_deliveries`: one row per text sent, with ClickSend's message id, a status (`sent` or `failed`) and a short error code. The number appears only as a keyed digest and its last four digits; the code and text are never stored. Kept 90 days.
- `sms_inbound_messages`: one row per reply received, with the keyword matched and the number's digest, so a retried webhook is applied once. Kept 30 days.
- `sms_opt_outs`: one row per number that texted STOP and hasn't texted START since, by the number's digest. Kept until START.
- Logs show the last four digits and a status word, never the number, the code or the text.

**Follow-up (not built yet):** delivery receipts. Today a text is `sent` when ClickSend accepts it. Recording whether it reached the handset needs a ClickSend delivery-receipt webhook or a receipt sync job, as in the house ClickSend guide.
