# Email sign-in for Rewards members (loyalty parity: some members joined with an email, not a phone).
#
# A member signs in with their phone, or with an email in one of two ways:
# - an email-only account (no phone): its address is its only sign-in, so at most one open
#   email-only account holds a given address (partial unique index below);
# - a phone account whose address is verified, when it is the only open account that could answer
#   to that address. A verified address may still be shared by several phone accounts (consent and
#   unsubscribe work per address; slices N2/N3): such an address signs in to none of them.
#   ConsumerEmailSignIn decides.
#
# - consumer_accounts.email_digest: a keyed HMAC of the canonical address (ConsumerEmail.digest,
#   keyed by the permanent MARKETING_CONSENT_KEY), kept in step with the encrypted email column, so
#   an address can be looked up without deterministic encryption. The backfill also rewrites each
#   stored address in canonical form, so the column and its digest agree.
# - An open account needs a phone or an email; an active one needs a verified phone or email.
# - consumer_otp_challenges carry their channel; an email code records the address digest only.
# - consumer_email_guards: the per-address send and wrong-code limits (like consumer_phone_guards),
#   keyed by digest, plus a daily send cap.
class AddEmailSignInToConsumerAccounts < ActiveRecord::Migration[8.0]
  class MigrationAccount < ActiveRecord::Base
    self.table_name = "consumer_accounts"
    encrypts :email
  end

  def up
    add_column :consumer_accounts, :email_digest, :string

    MigrationAccount.where.not(email: nil).find_each do |account|
      email = ConsumerEmail.canonical(account.email)
      account.update_columns(email: email, email_digest: email && ConsumerEmail.digest(email))
    end
    add_index :consumer_accounts, :email_digest, unique: true,
              where: "phone_e164 IS NULL AND status <> 'closed'",
              name: "index_consumer_accounts_on_email_only_sign_in"
    add_index :consumer_accounts, :email_digest, where: "email_digest IS NOT NULL",
              name: "index_consumer_accounts_on_email_digest"

    execute <<~SQL.squish
      ALTER TABLE consumer_accounts
        DROP CONSTRAINT consumer_accounts_open_requires_phone,
        DROP CONSTRAINT consumer_accounts_active_requires_verified_phone,
        DROP CONSTRAINT consumer_accounts_suspension_shape,
        ADD CONSTRAINT consumer_accounts_email_digest_matches_email
          CHECK ((email IS NULL) = (email_digest IS NULL)),
        ADD CONSTRAINT consumer_accounts_open_requires_contact
          CHECK (status = 'closed' OR phone_e164 IS NOT NULL OR email IS NOT NULL),
        ADD CONSTRAINT consumer_accounts_active_requires_verified_contact
          CHECK (status <> 'active' OR phone_verified_at IS NOT NULL OR email_verified_at IS NOT NULL),
        ADD CONSTRAINT consumer_accounts_suspension_shape CHECK (
          CASE WHEN status = 'suspended' THEN
            suspended_at IS NOT NULL AND (phone_verified_at IS NOT NULL OR email_verified_at IS NOT NULL)
            AND suspended_reason IS NOT NULL
            AND char_length(btrim(suspended_reason)) BETWEEN 1 AND 300
          ELSE suspended_at IS NULL AND suspended_reason IS NULL AND suspended_by_staff_user_id IS NULL
          END
        )
    SQL

    add_column :consumer_otp_challenges, :channel, :string, null: false, default: "phone"
    add_column :consumer_otp_challenges, :email_digest, :string
    change_column_null :consumer_otp_challenges, :phone_e164, true
    execute <<~SQL.squish
      ALTER TABLE consumer_otp_challenges
        DROP CONSTRAINT consumer_otp_challenges_valid_delivery_mode,
        ADD CONSTRAINT consumer_otp_challenges_valid_delivery_mode
          CHECK (delivery_mode IN ('sandbox', 'sms', 'email')),
        ADD CONSTRAINT consumer_otp_challenges_channel_contact CHECK (
          (channel = 'phone' AND phone_e164 IS NOT NULL AND email_digest IS NULL AND delivery_mode IN ('sandbox', 'sms'))
          OR (channel = 'email' AND phone_e164 IS NULL AND email_digest IS NOT NULL AND delivery_mode = 'email')
        )
    SQL

    create_table :consumer_email_guards do |t|
      t.string :email_digest, null: false
      t.datetime :otp_request_times, array: true, null: false, default: []
      t.datetime :failed_attempt_times, array: true, null: false, default: []
      t.datetime :locked_until
      t.datetime :last_verified_at
      t.timestamps
    end
    add_index :consumer_email_guards, :email_digest, unique: true
    execute <<~SQL.squish
      ALTER TABLE consumer_email_guards ADD CONSTRAINT consumer_email_guards_window_sizes
        CHECK (cardinality(otp_request_times) <= 10 AND cardinality(failed_attempt_times) <= 5)
    SQL
  end

  def down
    # Email-only accounts can't exist without this change.
    raise ActiveRecord::IrreversibleMigration, "email-only accounts exist" if
      select_value("SELECT 1 FROM consumer_accounts WHERE status <> 'closed' AND phone_e164 IS NULL LIMIT 1")

    drop_table :consumer_email_guards
    execute "DELETE FROM consumer_otp_challenges WHERE channel = 'email'"
    execute <<~SQL.squish
      ALTER TABLE consumer_otp_challenges
        DROP CONSTRAINT consumer_otp_challenges_channel_contact,
        DROP CONSTRAINT consumer_otp_challenges_valid_delivery_mode,
        ADD CONSTRAINT consumer_otp_challenges_valid_delivery_mode CHECK (delivery_mode IN ('sandbox', 'sms'))
    SQL
    change_column_null :consumer_otp_challenges, :phone_e164, false
    remove_column :consumer_otp_challenges, :email_digest
    remove_column :consumer_otp_challenges, :channel

    execute <<~SQL.squish
      ALTER TABLE consumer_accounts
        DROP CONSTRAINT consumer_accounts_email_digest_matches_email,
        DROP CONSTRAINT consumer_accounts_open_requires_contact,
        DROP CONSTRAINT consumer_accounts_active_requires_verified_contact,
        DROP CONSTRAINT consumer_accounts_suspension_shape,
        ADD CONSTRAINT consumer_accounts_open_requires_phone CHECK (status = 'closed' OR phone_e164 IS NOT NULL),
        ADD CONSTRAINT consumer_accounts_active_requires_verified_phone
          CHECK (status <> 'active' OR phone_verified_at IS NOT NULL),
        ADD CONSTRAINT consumer_accounts_suspension_shape CHECK (
          CASE WHEN status = 'suspended' THEN
            suspended_at IS NOT NULL AND phone_verified_at IS NOT NULL AND suspended_reason IS NOT NULL
            AND char_length(btrim(suspended_reason)) BETWEEN 1 AND 300
          ELSE suspended_at IS NULL AND suspended_reason IS NULL AND suspended_by_staff_user_id IS NULL
          END
        )
    SQL
    remove_index :consumer_accounts, name: "index_consumer_accounts_on_email_digest"
    remove_index :consumer_accounts, name: "index_consumer_accounts_on_email_only_sign_in"
    remove_column :consumer_accounts, :email_digest
  end
end
