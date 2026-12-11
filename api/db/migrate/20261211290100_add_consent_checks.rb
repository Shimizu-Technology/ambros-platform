# Slice N2 review: the database backs up the consent rules the app keeps.
#   - email_marketing_opt_in needs email_consent_at, like the SMS pair;
#   - a closed account has marketing emails off too (closed_is_anonymized gains the email side);
#   - an opt-in's wording is never blank, and its hash is a real SHA-256.
#
# Live-safe, like 20261211210100: consumer_accounts is in use, so each CHECK is added NOT VALID in a
# short transaction that gives up after 5 seconds rather than queue behind a long lock, then
# validated outside it (VALIDATE CONSTRAINT takes only a SHARE UPDATE EXCLUSIVE lock). Each step is
# guarded, so a retry after a partial run picks up where it stopped.
class AddConsentChecks < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  CLOSED_OLD = "status <> 'closed' OR (phone_e164 IS NULL AND email IS NULL " \
               "AND closed_at IS NOT NULL AND anonymized_at IS NOT NULL AND sms_marketing_opt_in = false)".freeze
  CLOSED_NEW = "status <> 'closed' OR (phone_e164 IS NULL AND email IS NULL " \
               "AND closed_at IS NOT NULL AND anonymized_at IS NOT NULL AND sms_marketing_opt_in = false " \
               "AND email_marketing_opt_in = false)".freeze
  EMAIL_OPT_IN = "email_marketing_opt_in = false OR email_consent_at IS NOT NULL".freeze
  WORDING = "action <> 'opt_in' OR (char_length(btrim(consent_text_version)) > 0 " \
            "AND char_length(btrim(consent_text)) > 0 AND consent_text_sha256 ~ '^[0-9a-f]{64}$')".freeze

  def up
    transaction do
      execute "SET LOCAL lock_timeout = '5s'"
      unless check_constraint_exists?(:consumer_accounts, name: "consumer_accounts_email_opt_in_requires_consent_at")
        add_check_constraint :consumer_accounts, EMAIL_OPT_IN,
                             name: "consumer_accounts_email_opt_in_requires_consent_at", validate: false
      end
      remove_check_constraint :consumer_accounts, name: "consumer_accounts_closed_is_anonymized", if_exists: true
      add_check_constraint :consumer_accounts, CLOSED_NEW, name: "consumer_accounts_closed_is_anonymized", validate: false
      unless check_constraint_exists?(:consent_events, name: "consent_events_opt_in_wording_not_blank")
        add_check_constraint :consent_events, WORDING, name: "consent_events_opt_in_wording_not_blank", validate: false
      end
    end
    validate_check_constraint :consumer_accounts, name: "consumer_accounts_email_opt_in_requires_consent_at"
    validate_check_constraint :consumer_accounts, name: "consumer_accounts_closed_is_anonymized"
    validate_check_constraint :consent_events, name: "consent_events_opt_in_wording_not_blank"
  end

  def down
    transaction do
      execute "SET LOCAL lock_timeout = '5s'"
      remove_check_constraint :consent_events, name: "consent_events_opt_in_wording_not_blank", if_exists: true
      remove_check_constraint :consumer_accounts, name: "consumer_accounts_closed_is_anonymized", if_exists: true
      add_check_constraint :consumer_accounts, CLOSED_OLD, name: "consumer_accounts_closed_is_anonymized", validate: false
      remove_check_constraint :consumer_accounts, name: "consumer_accounts_email_opt_in_requires_consent_at",
                              if_exists: true
    end
    validate_check_constraint :consumer_accounts, name: "consumer_accounts_closed_is_anonymized"
  end
end
