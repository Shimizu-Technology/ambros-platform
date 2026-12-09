class CreateConsumerRewardsAuth < ActiveRecord::Migration[8.1]
  def change
    # Lane 2: Current Guam 21+ Rewards consumers. Strictly separate from staff_users (Clerk).
    create_table :consumer_accounts do |t|
      t.string :public_reference, null: false

      # PII columns stored via Rails Active Record Encryption.
      # phone_e164 is deterministic (exact lookup + uniqueness); email is not.
      # Both are NULL only after account-closure anonymization.
      t.text :phone_e164
      t.text :email

      # No date of birth, birth year or age is ever stored (Phase 2 grilling round 1). Signup checks
      # the submitted date in memory and keeps only when and how age was verified.
      t.string :status, null: false, default: "pending_verification"
      t.datetime :age_verified_at, null: false
      t.string :age_verification_method, null: false, default: "self_attested_dob"
      t.datetime :phone_verified_at

      # Unchecked-by-default attestations captured at signup.
      t.datetime :exclusion_attested_at, null: false
      t.datetime :residency_attested_at, null: false

      # Separate unchecked TCPA SMS marketing consent box.
      t.boolean :sms_marketing_opt_in, null: false, default: false
      t.datetime :sms_consent_at

      t.datetime :closed_at
      t.datetime :anonymized_at

      t.timestamps
    end

    add_index :consumer_accounts, :public_reference, unique: true
    add_index :consumer_accounts, :phone_e164, unique: true, where: "phone_e164 IS NOT NULL"
    add_index :consumer_accounts, %i[status created_at]

    add_check_constraint :consumer_accounts,
                         "status IN ('pending_verification', 'active', 'closed')",
                         name: "consumer_accounts_valid_status"
    add_check_constraint :consumer_accounts,
                         "age_verification_method IN ('self_attested_dob')",
                         name: "consumer_accounts_valid_age_verification_method"
    add_check_constraint :consumer_accounts,
                         "status = 'closed' OR phone_e164 IS NOT NULL",
                         name: "consumer_accounts_open_requires_phone"
    add_check_constraint :consumer_accounts,
                         "status <> 'closed' OR (phone_e164 IS NULL AND email IS NULL " \
                         "AND closed_at IS NOT NULL AND anonymized_at IS NOT NULL AND sms_marketing_opt_in = false)",
                         name: "consumer_accounts_closed_is_anonymized"
    add_check_constraint :consumer_accounts,
                         "status <> 'active' OR phone_verified_at IS NOT NULL",
                         name: "consumer_accounts_active_requires_verified_phone"
    add_check_constraint :consumer_accounts,
                         "sms_marketing_opt_in = false OR sms_consent_at IS NOT NULL",
                         name: "consumer_accounts_sms_opt_in_requires_consent_at"

    create_table :consumer_otp_challenges do |t|
      t.references :consumer_account, null: false, foreign_key: { on_delete: :cascade }
      t.text :phone_e164, null: false
      t.string :purpose, null: false
      t.string :delivery_mode, null: false
      t.string :code_hash, null: false
      t.datetime :expires_at, null: false
      t.integer :attempts, null: false, default: 0
      # consumed_at: the code can no longer be used (verified, superseded, or delivery failed).
      # verified_at: set only when the correct code was entered.
      t.datetime :consumed_at
      t.datetime :verified_at
      t.datetime :delivery_failed_at
      t.string :requested_ip_hash

      t.timestamps
    end

    add_index :consumer_otp_challenges, %i[phone_e164 created_at]
    add_index :consumer_otp_challenges, :expires_at
    add_index :consumer_otp_challenges, :consumed_at
    add_check_constraint :consumer_otp_challenges,
                         "purpose IN ('signup', 'sign_in')",
                         name: "consumer_otp_challenges_valid_purpose"
    add_check_constraint :consumer_otp_challenges,
                         "delivery_mode IN ('sandbox', 'sms')",
                         name: "consumer_otp_challenges_valid_delivery_mode"
    add_check_constraint :consumer_otp_challenges,
                         "attempts >= 0 AND attempts <= 5",
                         name: "consumer_otp_challenges_attempts_range"
    add_check_constraint :consumer_otp_challenges,
                         "verified_at IS NULL OR consumed_at IS NOT NULL",
                         name: "consumer_otp_challenges_verified_is_consumed"
    add_check_constraint :consumer_otp_challenges,
                         "delivery_failed_at IS NULL OR (consumed_at IS NOT NULL AND verified_at IS NULL)",
                         name: "consumer_otp_challenges_failed_delivery_is_unusable"

    # Per-number OTP guard, keyed by an HMAC of the phone (no PII), kept whether or not an account
    # exists so known and unknown numbers are throttled and locked identically.
    create_table :consumer_phone_guards do |t|
      t.string :phone_digest, null: false
      # Sliding windows: the accepted code requests and the wrong codes that still count, newest last.
      t.datetime :otp_request_times, array: true, null: false, default: []
      t.datetime :failed_attempt_times, array: true, null: false, default: []
      t.datetime :locked_until
      t.datetime :last_verified_at

      t.timestamps
    end

    add_index :consumer_phone_guards, :phone_digest, unique: true
    add_index :consumer_phone_guards, :updated_at
    add_check_constraint :consumer_phone_guards,
                         "cardinality(otp_request_times) <= 3 AND cardinality(failed_attempt_times) <= 5",
                         name: "consumer_phone_guards_window_sizes"

    create_table :consumer_sessions do |t|
      t.references :consumer_account, null: false, foreign_key: { on_delete: :cascade }
      t.string :public_id, null: false
      t.datetime :refresh_expires_at, null: false
      # Hard cap: refreshes slide refresh_expires_at but never past this (created_at + 90 days).
      t.datetime :absolute_expires_at, null: false
      t.datetime :last_refreshed_at
      t.datetime :revoked_at
      t.string :revoked_reason

      t.timestamps
    end

    add_index :consumer_sessions, :public_id, unique: true
    add_index :consumer_sessions, :revoked_at
    add_index :consumer_sessions, :refresh_expires_at
    add_check_constraint :consumer_sessions,
                         "refresh_expires_at <= absolute_expires_at",
                         name: "consumer_sessions_refresh_within_absolute_lifetime"
    add_check_constraint :consumer_sessions,
                         "absolute_expires_at <= created_at + interval '90 days'",
                         name: "consumer_sessions_absolute_lifetime_max_90_days"

    # Every refresh token a session has ever had, stored only as SHA-256 digests. Exactly one row per
    # session is current (superseded_at IS NULL); presenting any superseded token revokes the session.
    create_table :consumer_refresh_tokens do |t|
      # No standalone index: the (consumer_session_id, generation) unique index leads with it.
      t.references :consumer_session, null: false, index: false, foreign_key: { on_delete: :cascade }
      t.string :token_digest, null: false
      t.integer :generation, null: false
      t.datetime :superseded_at

      t.timestamps
    end

    add_index :consumer_refresh_tokens, :token_digest, unique: true
    add_index :consumer_refresh_tokens, %i[consumer_session_id generation], unique: true,
              name: "index_consumer_refresh_tokens_on_session_and_generation"
    add_index :consumer_refresh_tokens, :consumer_session_id,
              unique: true, where: "superseded_at IS NULL",
              name: "index_consumer_refresh_tokens_one_current_per_session"
  end
end
