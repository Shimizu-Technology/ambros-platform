class CreateRewardQrBatchesCodesAndLedger < ActiveRecord::Migration[8.1]
  def up
    # A printed run of QR cards for one brand. Raw tokens exist only while the one-time card PDF is
    # built at creation; afterwards only their HMAC digests (reward_qr_codes.code_hmac_hash) remain.
    create_table :reward_qr_batches do |t|
      t.string :public_reference, null: false
      t.string :label, null: false
      t.references :brand, null: false, foreign_key: { on_delete: :restrict }
      t.integer :points_value, null: false
      t.integer :codes_count, null: false
      t.datetime :expires_at, null: false
      t.datetime :pdf_generated_at, null: false
      t.datetime :voided_at
      t.references :created_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.references :voided_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }

      t.timestamps
    end

    add_index :reward_qr_batches, :public_reference, unique: true
    add_index :reward_qr_batches, :created_at
    add_check_constraint :reward_qr_batches, "points_value BETWEEN 1 AND 1000",
                         name: "reward_qr_batches_points_value_range"
    add_check_constraint :reward_qr_batches, "codes_count BETWEEN 1 AND 500",
                         name: "reward_qr_batches_codes_count_range"
    add_check_constraint :reward_qr_batches, "expires_at > created_at",
                         name: "reward_qr_batches_expires_after_creation"
    add_check_constraint :reward_qr_batches, "char_length(label) BETWEEN 1 AND 120",
                         name: "reward_qr_batches_label_length"

    create_table :reward_qr_codes do |t|
      t.references :reward_qr_batch, null: false, index: false, foreign_key: { on_delete: :restrict }
      t.integer :serial, null: false
      # HMAC-SHA256 (REWARD_QR_HMAC_KEY) of the normalized token. Never the token itself.
      t.string :code_hmac_hash, null: false
      # The preview purge resets a purged member's cards (both claim columns NULL) before it
      # deletes the account, so printed demo cards can be claimed again. SET NULL is only a backstop.
      t.references :claimed_by_consumer, foreign_key: { to_table: :consumer_accounts, on_delete: :nullify }
      t.datetime :claimed_at
      t.datetime :voided_at

      t.timestamps
    end

    add_index :reward_qr_codes, :code_hmac_hash, unique: true
    add_index :reward_qr_codes, %i[reward_qr_batch_id serial], unique: true
    add_check_constraint :reward_qr_codes, "code_hmac_hash ~ '^[0-9a-f]{64}$'",
                         name: "reward_qr_codes_hmac_hash_only"
    add_check_constraint :reward_qr_codes, "serial >= 1",
                         name: "reward_qr_codes_positive_serial"
    add_check_constraint :reward_qr_codes, "claimed_by_consumer_id IS NULL OR claimed_at IS NOT NULL",
                         name: "reward_qr_codes_claimer_requires_claimed_at"

    # Append-only points ledger. A member's balance is SUM(delta_points).
    create_table :reward_ledger_entries do |t|
      t.references :consumer_account, null: false, index: false, foreign_key: { on_delete: :restrict }
      t.string :entry_kind, null: false
      t.integer :delta_points, null: false
      t.string :idempotency_key, null: false
      t.references :reward_qr_code, index: false, foreign_key: { on_delete: :restrict }
      t.string :reason, null: false
      t.datetime :created_at, null: false, default: -> { "CURRENT_TIMESTAMP" }
    end

    add_index :reward_ledger_entries, :idempotency_key, unique: true
    add_index :reward_ledger_entries, :reward_qr_code_id, unique: true, where: "reward_qr_code_id IS NOT NULL",
                                                          name: "index_reward_ledger_entries_one_per_qr_code"
    add_index :reward_ledger_entries, %i[consumer_account_id id]
    add_check_constraint :reward_ledger_entries, "entry_kind IN ('qr_claim')",
                         name: "reward_ledger_entries_valid_kind"
    add_check_constraint :reward_ledger_entries, "delta_points <> 0",
                         name: "reward_ledger_entries_nonzero_delta"
    add_check_constraint :reward_ledger_entries,
                         "entry_kind <> 'qr_claim' OR (reward_qr_code_id IS NOT NULL AND delta_points > 0)",
                         name: "reward_ledger_entries_qr_claim_shape"

    execute <<~SQL
      -- Tobacco is blocked from QR batches at the database layer (spec §4 Scope & DB/Admin Locks).
      CREATE OR REPLACE FUNCTION enforce_reward_qr_batch_brand_not_tobacco()
      RETURNS trigger AS $$
      DECLARE
        category_id bigint;
        category_slug text;
        corporate_only boolean;
      BEGIN
        -- Lock the brand row FOR SHARE and its category row FOR KEY SHARE until this transaction
        -- ends. A concurrent brand move (row lock on the brand) or a category slug change (a slug
        -- UPDATE takes FOR UPDATE because slug has a unique index) either waits and then sees this
        -- batch, or commits first and this read returns its new values. FOR KEY SHARE on the
        -- category lets ordinary category edits (name, sort order: FOR NO KEY UPDATE) through, so
        -- a loader that updates brand_categories before brands can't deadlock with this insert.
        -- The two rows are read separately on purpose: a single locking JOIN re-checked after a
        -- concurrent brand update can return no row at all (the join no longer matches).
        -- Every function here pins search_path and names public.<table>, so a session's temp
        -- table can't shadow the table a guard reads.
        SELECT brand_category_id, is_tobacco_corporate_only
          INTO category_id, corporate_only
          FROM public.brands
         WHERE id = NEW.brand_id
           FOR SHARE;
        IF NOT FOUND THEN
          RETURN NEW; -- the brand_id foreign key reports a missing brand
        END IF;

        SELECT slug INTO category_slug FROM public.brand_categories WHERE id = category_id FOR KEY SHARE;

        IF category_slug IS NULL OR category_slug = 'tobacco' OR corporate_only IS NOT FALSE THEN
          RAISE EXCEPTION 'reward_qr_batches cannot reference a tobacco brand'
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER enforce_reward_qr_batch_brand_not_tobacco
      BEFORE INSERT OR UPDATE OF brand_id ON reward_qr_batches
      FOR EACH ROW
      EXECUTE FUNCTION enforce_reward_qr_batch_brand_not_tobacco();

      -- A brand referenced by a QR batch can never be moved into tobacco.
      CREATE OR REPLACE FUNCTION prevent_reward_qr_brand_tobacco_reclassification()
      RETURNS trigger AS $$
      DECLARE
        category_slug text;
      BEGIN
        -- FOR KEY SHARE on the target category conflicts with a concurrent slug change of that
        -- category (FOR UPDATE), so this move and a rename to tobacco
        -- (prevent_reward_qr_category_tobacco_reclassification) are serialized: whichever commits
        -- second sees the other's change and is refused. Non-slug category edits don't block.
        SELECT slug INTO category_slug FROM public.brand_categories WHERE id = NEW.brand_category_id FOR KEY SHARE;

        IF (category_slug = 'tobacco' OR NEW.is_tobacco_corporate_only IS TRUE)
           AND EXISTS (SELECT 1 FROM public.reward_qr_batches WHERE brand_id = NEW.id) THEN
          RAISE EXCEPTION 'brand % is referenced by reward_qr_batches and cannot be reclassified as tobacco', NEW.id
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER prevent_reward_qr_brand_tobacco_reclassification
      BEFORE UPDATE OF brand_category_id, is_tobacco_corporate_only ON brands
      FOR EACH ROW
      EXECUTE FUNCTION prevent_reward_qr_brand_tobacco_reclassification();

      -- Same guard one level up: a category holding QR-batch brands can't become 'tobacco'. The
      -- slug UPDATE already holds this category row's FOR UPDATE lock when the trigger runs, so a
      -- concurrent brand move into it (or a batch insert on one of its brands) waits on the
      -- FOR KEY SHARE reads above; a move or insert that committed first is visible to this
      -- EXISTS (READ COMMITTED, new snapshot).
      CREATE OR REPLACE FUNCTION prevent_reward_qr_category_tobacco_reclassification()
      RETURNS trigger AS $$
      BEGIN
        IF NEW.slug = 'tobacco' AND OLD.slug IS DISTINCT FROM 'tobacco' AND EXISTS (
          SELECT 1 FROM public.reward_qr_batches AS batch
          JOIN public.brands AS brand ON brand.id = batch.brand_id
          WHERE brand.brand_category_id = NEW.id
        ) THEN
          RAISE EXCEPTION 'brand category % holds brands referenced by reward_qr_batches and cannot become tobacco', NEW.id
            USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER prevent_reward_qr_category_tobacco_reclassification
      BEFORE UPDATE OF slug ON brand_categories
      FOR EACH ROW
      EXECUTE FUNCTION prevent_reward_qr_category_tobacco_reclassification();

      -- A code's digest never changes, and once claimed, neither claim column may change. Two
      -- exceptions:
      --   * the preview purge resets a claimed card (claimed_by_consumer_id AND claimed_at both
      --     NULL) so the printed demo cards can be claimed again, but only inside its purge window
      --     (SET LOCAL ambros.reward_ledger_purge = 'on') on a preview, development or test
      --     database, mirroring protect_reward_ledger_entries; production never resets a claim;
      --   * the FK's ON DELETE SET NULL on claimed_by_consumer_id (claimed_at unchanged), allowed
      --     only once that account row is really gone. A direct clear while the member exists is
      --     refused, so the member's own retry keeps getting its 200 replay instead of a 409.
      CREATE OR REPLACE FUNCTION protect_reward_qr_code_claims()
      RETURNS trigger AS $$
      DECLARE
        marker_env text;
      BEGIN
        IF NEW.code_hmac_hash IS DISTINCT FROM OLD.code_hmac_hash
           OR NEW.reward_qr_batch_id IS DISTINCT FROM OLD.reward_qr_batch_id
           OR NEW.serial IS DISTINCT FROM OLD.serial THEN
          RAISE EXCEPTION 'reward_qr_codes identity columns are immutable'
            USING ERRCODE = '23514';
        END IF;

        IF OLD.claimed_at IS NULL
           OR (NEW.claimed_at IS NOT DISTINCT FROM OLD.claimed_at
               AND NEW.claimed_by_consumer_id IS NOT DISTINCT FROM OLD.claimed_by_consumer_id) THEN
          RETURN NEW;
        END IF;

        IF NEW.claimed_at IS NULL AND NEW.claimed_by_consumer_id IS NULL THEN
          SELECT platform_environment INTO marker_env FROM public.platform_runtime_markers LIMIT 1;
          IF current_setting('ambros.reward_ledger_purge', true) = 'on'
             AND marker_env IN ('preview', 'development', 'test') THEN
            RETURN NEW;
          END IF;
        ELSIF NEW.claimed_at IS NOT DISTINCT FROM OLD.claimed_at
              AND NEW.claimed_by_consumer_id IS NULL
              AND OLD.claimed_by_consumer_id IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM public.consumer_accounts WHERE id = OLD.claimed_by_consumer_id) THEN
          RETURN NEW;
        END IF;

        RAISE EXCEPTION 'a claimed reward_qr_code cannot be unclaimed or reassigned'
          USING ERRCODE = '23514';
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER protect_reward_qr_code_claims
      BEFORE UPDATE ON reward_qr_codes
      FOR EACH ROW
      EXECUTE FUNCTION protect_reward_qr_code_claims();

      -- reward_ledger_entries is append-only. UPDATE always raises. DELETE and TRUNCATE raise too,
      -- except for the preview purge: it sets ambros.reward_ledger_purge = 'on' for its own
      -- transaction (SET LOCAL), and even then only a database whose platform_runtime_markers row
      -- says preview, development or test lets rows go. A production database never deletes them,
      -- and neither does a database with no marker.
      CREATE OR REPLACE FUNCTION protect_reward_ledger_entries()
      RETURNS trigger AS $$
      DECLARE
        marker_env text;
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          RAISE EXCEPTION 'reward_ledger_entries is append-only; UPDATE operations are forbidden';
        END IF;

        SELECT platform_environment INTO marker_env FROM public.platform_runtime_markers LIMIT 1;

        IF current_setting('ambros.reward_ledger_purge', true) = 'on'
           AND marker_env IN ('preview', 'development', 'test') THEN
          IF TG_OP = 'DELETE' THEN
            RETURN OLD;
          END IF;
          RETURN NULL;
        END IF;

        RAISE EXCEPTION 'reward_ledger_entries is append-only; % operations are forbidden (platform_environment=%)',
          TG_OP, COALESCE(marker_env, 'unset');
      END;
      $$ LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp;

      CREATE TRIGGER reward_ledger_entries_append_only
      BEFORE UPDATE OR DELETE ON reward_ledger_entries
      FOR EACH ROW
      EXECUTE FUNCTION protect_reward_ledger_entries();

      CREATE TRIGGER reward_ledger_entries_no_truncate
      BEFORE TRUNCATE ON reward_ledger_entries
      FOR EACH STATEMENT
      EXECUTE FUNCTION protect_reward_ledger_entries();
    SQL
  end

  def down
    execute <<~SQL
      DROP TRIGGER IF EXISTS reward_ledger_entries_no_truncate ON reward_ledger_entries;
      DROP TRIGGER IF EXISTS reward_ledger_entries_append_only ON reward_ledger_entries;
      DROP FUNCTION IF EXISTS protect_reward_ledger_entries();
      DROP TRIGGER IF EXISTS protect_reward_qr_code_claims ON reward_qr_codes;
      DROP FUNCTION IF EXISTS protect_reward_qr_code_claims();
      DROP TRIGGER IF EXISTS prevent_reward_qr_category_tobacco_reclassification ON brand_categories;
      DROP FUNCTION IF EXISTS prevent_reward_qr_category_tobacco_reclassification();
      DROP TRIGGER IF EXISTS prevent_reward_qr_brand_tobacco_reclassification ON brands;
      DROP FUNCTION IF EXISTS prevent_reward_qr_brand_tobacco_reclassification();
      DROP TRIGGER IF EXISTS enforce_reward_qr_batch_brand_not_tobacco ON reward_qr_batches;
      DROP FUNCTION IF EXISTS enforce_reward_qr_batch_brand_not_tobacco();
    SQL

    # Dropping the ledger table needs no DELETE, so the append-only trigger doesn't block rollback.
    drop_table :reward_ledger_entries
    drop_table :reward_qr_codes
    drop_table :reward_qr_batches
  end
end
