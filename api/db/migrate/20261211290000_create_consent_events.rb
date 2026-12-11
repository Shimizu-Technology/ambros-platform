# Slice N2: the marketing consent record (legal-compliance LC-10, LC-11, LC-22).
#
# consent_events is append-only and keyed by an HMAC of the normalized phone or email, with no
# foreign key to consumer_accounts, so closing (anonymizing) an account never erases the proof
# that someone agreed to, or stopped, marketing texts or emails. The database refuses UPDATE
# always, and DELETE or TRUNCATE outside a spec or preview purge window (SET LOCAL
# ambros.consent_events_purge = 'on' on a preview, development or test database), mirroring
# protect_reward_ledger_entries.
#
# consumer_accounts keeps the booleans as the fast read: email_marketing_opt_in and
# email_consent_at join the existing SMS pair, and *_consent_version names the wording the current
# consent was given under. email_verified_at stays NULL until email verification ships.
class CreateConsentEvents < ActiveRecord::Migration[8.1]
  def up
    create_table :consent_events do |t|
      t.string :channel, null: false
      t.string :action, null: false
      t.string :source, null: false
      t.string :contact_hmac, null: false
      # No foreign key: the row outlives the account.
      t.bigint :consumer_account_id
      t.string :consent_text_version
      t.text :consent_text
      t.string :consent_text_sha256
      # The reply word for a texted STOP (N5); NULL otherwise.
      t.string :inbound_keyword
      t.datetime :occurred_at, null: false
      t.datetime :created_at, null: false, default: -> { "CURRENT_TIMESTAMP" }
    end

    add_index :consent_events, %i[channel contact_hmac occurred_at id], name: "index_consent_events_on_contact"
    add_index :consent_events, %i[consumer_account_id channel occurred_at id], name: "index_consent_events_on_account"

    add_check_constraint :consent_events, "channel IN ('email', 'sms')", name: "consent_events_valid_channel"
    add_check_constraint :consent_events, "action IN ('opt_in', 'opt_out')", name: "consent_events_valid_action"
    add_check_constraint :consent_events,
                         "source IN ('signup', 'preferences', 'unsubscribe_link', 'staff', 'import', 'keyword')",
                         name: "consent_events_valid_source"
    # An opt-in is only proof with the exact words the person agreed to.
    add_check_constraint :consent_events,
                         "action <> 'opt_in' OR (consent_text_version IS NOT NULL AND consent_text IS NOT NULL " \
                         "AND consent_text_sha256 IS NOT NULL)",
                         name: "consent_events_opt_in_has_wording"

    add_column :consumer_accounts, :email_marketing_opt_in, :boolean, null: false, default: false
    add_column :consumer_accounts, :email_consent_at, :datetime
    add_column :consumer_accounts, :email_verified_at, :datetime
    add_column :consumer_accounts, :sms_consent_version, :string
    add_column :consumer_accounts, :email_consent_version, :string

    execute <<~SQL
      CREATE OR REPLACE FUNCTION protect_consent_events()
      RETURNS trigger AS $$
      DECLARE
        marker_env text;
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'consent_events is append-only; UPDATE operations are forbidden';
        END IF;

        SELECT platform_environment INTO marker_env FROM public.platform_runtime_markers LIMIT 1;

        IF current_setting('ambros.consent_events_purge', true) = 'on'
           AND marker_env IN ('preview', 'development', 'test') THEN
          IF TG_OP = 'DELETE' THEN
            RETURN OLD;
          END IF;
          RETURN NULL;
        END IF;

        RAISE EXCEPTION 'consent_events is append-only; % operations are forbidden (platform_environment=%)',
          TG_OP, COALESCE(marker_env, 'unset');
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER consent_events_append_only
      BEFORE UPDATE OR DELETE ON consent_events
      FOR EACH ROW
      EXECUTE FUNCTION protect_consent_events();

      CREATE TRIGGER consent_events_no_truncate
      BEFORE TRUNCATE ON consent_events
      FOR EACH STATEMENT
      EXECUTE FUNCTION protect_consent_events();
    SQL
  end

  def down
    execute <<~SQL
      DROP TRIGGER IF EXISTS consent_events_no_truncate ON consent_events;
      DROP TRIGGER IF EXISTS consent_events_append_only ON consent_events;
      DROP FUNCTION IF EXISTS protect_consent_events();
    SQL

    remove_column :consumer_accounts, :email_consent_version
    remove_column :consumer_accounts, :sms_consent_version
    remove_column :consumer_accounts, :email_verified_at
    remove_column :consumer_accounts, :email_consent_at
    remove_column :consumer_accounts, :email_marketing_opt_in
    drop_table :consent_events
  end
end
