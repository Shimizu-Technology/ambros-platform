# Be sure to restart your server when you modify this file.

# Configure parameters to be partially matched (e.g. passw matches password) and filtered from the log file.
# Use this to limit dissemination of sensitive information.
# See the ActiveSupport::ParameterFilter documentation for supported notations and behaviors.
Rails.application.config.filter_parameters += [
  :passw,
  :email,
  :secret,
  :token,
  :_key,
  :crypt,
  :salt,
  :certificate,
  :otp,
  :ssn,
  :cvv,
  :cvc,
  :contact_name,
  :contact_email,
  :contact_phone,
  :organization_name,
  :message,
  :details_json,
  :applicant_full_name,
  :applicant_email,
  :applicant_phone,
  :applicant_address,
  :answers,
  :answers_json,
  :internal_notes,
  # Inquiry notes (POST /admin/inquiries/:id/notes sends note[body]) and the inquiry search box,
  # which holds names, emails and phone numbers. `q` is matched exactly so other keys stay readable.
  "note.body",
  /\Aq\z/,
  :legal_hold_reason,
  :phone,
  :address,
  :birth_date,
  :birth,
  :bday,
  :dob,
  # Split date-of-birth fields and bare OTP codes, matched exactly so unrelated keys stay readable.
  /\A(birth_|dob_)?(month|day|year)\z/i,
  /\A(otp_)?code\z/i,
  :turnstile_token,
  :cf_turnstile_response,
  :upload_token,
  # Rewards QR claim tokens (the claim body's "code" is already covered by the code pattern above).
  :qr_code,
  # Members lookup (slice M1): the member code and pickup code typed into the lookup box.
  :member_code,
  :pickup_code,
  :qr_token,
  :claim_code,
  :upload_tokens,
  :original_filename,
  :filename,
  # Member lists (slice N4): the CSV's text (emails, phone numbers) and an uploaded file, matched
  # exactly so other keys stay readable.
  /\Acsv\z/,
  /\Afile\z/,
  # Resend's webhook body (slice N4): addresses, sender, subject, headers, tags, and the open,
  # click, bounce and failure details (which can echo an address, an IP or a user agent).
  "data.to",
  "data.cc",
  "data.bcc",
  "data.reply_to",
  "data.from",
  "data.subject",
  "data.headers",
  "data.tags",
  "data.open",
  "data.click",
  "data.bounce",
  "data.failed",
  # ClickSend's inbound-SMS webhook (SMS sign-in): the member's number, our number, what they texted,
  # the text they replied to (originalbody, which can be our sign-in code), our reference, the
  # sender id and the account's username, in either spelling (original_body / originalbody), matched
  # exactly so other keys stay readable. The URL's secret `token` is already covered above.
  /\A(from|to|body|sms|original_?body|custom_?string|original_?sender_?id|username)\z/i
]
