# Slice N2 review: the database backs up the consent rules the app keeps.
#   - email_marketing_opt_in needs email_consent_at, like the SMS pair;
#   - a closed account has marketing emails off too (closed_is_anonymized gains the email side);
#   - an opt-in's wording is never blank, and its hash is a real SHA-256.
class AddConsentChecks < ActiveRecord::Migration[8.1]
  def up
    add_check_constraint :consumer_accounts, "email_marketing_opt_in = false OR email_consent_at IS NOT NULL",
                         name: "consumer_accounts_email_opt_in_requires_consent_at"

    remove_check_constraint :consumer_accounts, name: "consumer_accounts_closed_is_anonymized"
    add_check_constraint :consumer_accounts,
                         "status <> 'closed' OR (phone_e164 IS NULL AND email IS NULL " \
                         "AND closed_at IS NOT NULL AND anonymized_at IS NOT NULL AND sms_marketing_opt_in = false " \
                         "AND email_marketing_opt_in = false)",
                         name: "consumer_accounts_closed_is_anonymized"

    add_check_constraint :consent_events,
                         "action <> 'opt_in' OR (char_length(btrim(consent_text_version)) > 0 " \
                         "AND char_length(btrim(consent_text)) > 0 AND consent_text_sha256 ~ '^[0-9a-f]{64}$')",
                         name: "consent_events_opt_in_wording_not_blank"
  end

  def down
    remove_check_constraint :consent_events, name: "consent_events_opt_in_wording_not_blank"
    remove_check_constraint :consumer_accounts, name: "consumer_accounts_closed_is_anonymized"
    add_check_constraint :consumer_accounts,
                         "status <> 'closed' OR (phone_e164 IS NULL AND email IS NULL " \
                         "AND closed_at IS NOT NULL AND anonymized_at IS NOT NULL AND sms_marketing_opt_in = false)",
                         name: "consumer_accounts_closed_is_anonymized"
    remove_check_constraint :consumer_accounts, name: "consumer_accounts_email_opt_in_requires_consent_at"
  end
end
