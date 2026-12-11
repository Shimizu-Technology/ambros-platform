# Slice I1: inquiry notes become an append-only timeline. Before this, notes were one encrypted
# box (inquiries.internal_notes) that the last person to save overwrote.
#
# inquiry_notes: one row per note, with its author and time. The body is encrypted the same way
# the old column was. protect_inquiry_notes() guards the table in the database:
#   UPDATE    refused, except author_staff_user_id going to NULL because that staff row is gone
#             (the ON DELETE SET NULL foreign key), with every other column unchanged
#   DELETE    refused, except when the parent inquiry is already gone (the ON DELETE CASCADE from
#             an inquiry delete: the retention and preview purges), or inside the preview purge
#             window (setting ambros.inquiry_notes_purge = on on a preview/development/test marker)
#   TRUNCATE  refused outside that same purge window
#
# Data move: each non-blank internal_notes becomes that inquiry's first note (source "imported",
# no author, dated when the inquiry was last updated), and the old column is cleared. The column
# itself stays for one release so code still running during the deploy can't fail on it (the API
# shows any text that lands there as a legacy note); a later PR drops it.
#
# No DDL transaction: the table, its foreign keys (brief locks on inquiries and staff_users) and
# the trigger each commit on their own and are idempotent, so the locks are released before the
# backfill, which moves one inquiry per short transaction under its row lock. A retry is safe.
#
# Reversible: the way down copies each imported note back into internal_notes, then drops the
# table. Notes added after this migration are lost on the way down (there was nowhere to keep
# more than one).
class CreateInquiryNotes < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  BATCH = 200

  # Copies of the models as they are today, so later model changes can't break this migration.
  class MigrationInquiry < ActiveRecord::Base
    self.table_name = "inquiries"
    encrypts :internal_notes
  end

  class MigrationNote < ActiveRecord::Base
    self.table_name = "inquiry_notes"
    encrypts :body
  end

  def up
    create_table :inquiry_notes, if_not_exists: true do |t|
      t.bigint :inquiry_id, null: false
      t.bigint :author_staff_user_id
      t.text :body, null: false
      t.string :source, null: false, default: "staff"
      t.datetime :created_at, null: false
    end
    unless foreign_key_exists?(:inquiry_notes, :inquiries)
      add_foreign_key :inquiry_notes, :inquiries, on_delete: :cascade
    end
    unless foreign_key_exists?(:inquiry_notes, :staff_users, column: :author_staff_user_id)
      add_foreign_key :inquiry_notes, :staff_users, column: :author_staff_user_id, on_delete: :nullify
    end
    add_index :inquiry_notes, %i[inquiry_id created_at id], if_not_exists: true
    add_index :inquiry_notes, :author_staff_user_id, if_not_exists: true
    unless check_constraint_exists?(:inquiry_notes, name: "inquiry_notes_source_check")
      add_check_constraint :inquiry_notes, "source IN ('staff', 'imported', 'legacy_tab')", name: "inquiry_notes_source_check"
    end

    execute <<~SQL
      CREATE OR REPLACE FUNCTION public.protect_inquiry_notes() RETURNS trigger
        LANGUAGE plpgsql
        SET search_path TO 'pg_catalog', 'public', 'pg_temp'
        AS $$
      DECLARE
        marker_env text;
      BEGIN
        IF TG_OP = 'UPDATE' THEN
          IF OLD.author_staff_user_id IS NOT NULL AND NEW.author_staff_user_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM public.staff_users WHERE id = OLD.author_staff_user_id)
             AND NEW.id = OLD.id AND NEW.inquiry_id = OLD.inquiry_id AND NEW.body = OLD.body
             AND NEW.source = OLD.source AND NEW.created_at = OLD.created_at THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'inquiry notes cannot be changed once added';
        END IF;

        IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.inquiries WHERE id = OLD.inquiry_id) THEN
          RETURN OLD;
        END IF;

        SELECT platform_environment INTO marker_env FROM public.platform_runtime_markers LIMIT 1;
        IF current_setting('ambros.inquiry_notes_purge', true) = 'on'
           AND marker_env IN ('preview', 'development', 'test') THEN
          IF TG_OP = 'DELETE' THEN
            RETURN OLD;
          END IF;
          RETURN NULL;
        END IF;

        RAISE EXCEPTION 'inquiry notes are append-only; % operations are forbidden (platform_environment=%)',
          TG_OP, COALESCE(marker_env, 'unset');
      END;
      $$;
      DROP TRIGGER IF EXISTS inquiry_notes_append_only ON public.inquiry_notes;
      CREATE TRIGGER inquiry_notes_append_only BEFORE DELETE OR UPDATE ON public.inquiry_notes
        FOR EACH ROW EXECUTE FUNCTION public.protect_inquiry_notes();
      DROP TRIGGER IF EXISTS inquiry_notes_no_truncate ON public.inquiry_notes;
      CREATE TRIGGER inquiry_notes_no_truncate BEFORE TRUNCATE ON public.inquiry_notes
        FOR EACH STATEMENT EXECUTE FUNCTION public.protect_inquiry_notes();
    SQL

    move_notes_into_table
  end

  def down
    move_notes_back
    execute "DROP TABLE IF EXISTS public.inquiry_notes"
    execute "DROP FUNCTION IF EXISTS public.protect_inquiry_notes()"
  end

  private

  # One inquiry per short transaction, under its row lock (SELECT ... FOR UPDATE) on a fresh read:
  # the old code, still serving during the pre-deploy, can't write the box between the read and
  # the clear, so a note saved then is either imported here or left in the box (and shown as a
  # legacy note) — never lost. A retried migration doesn't import the same text twice.
  def move_notes_into_table
    [ MigrationInquiry, MigrationNote ].each(&:reset_column_information)
    MigrationInquiry.where("internal_notes IS NOT NULL").in_batches(of: BATCH) do |batch|
      batch.pluck(:id).each do |id|
        MigrationInquiry.transaction do
          inquiry = MigrationInquiry.lock.select(:id, :internal_notes, :updated_at).find_by(id: id)
          next if inquiry.nil? || inquiry.internal_notes.nil?

          text = inquiry.internal_notes.to_s.strip
          imported = MigrationNote.where(inquiry_id: id, source: "imported").map(&:body)
          if text.present? && !imported.include?(text)
            MigrationNote.create!(inquiry_id: id, body: text, source: "imported", created_at: inquiry.updated_at)
          end
          # update_columns: no callbacks, and updated_at stays as it was.
          inquiry.update_columns(internal_notes: nil)
        end
      end
    end
  end

  def move_notes_back
    return unless table_exists?(:inquiry_notes)

    [ MigrationInquiry, MigrationNote ].each(&:reset_column_information)
    MigrationNote.where(source: "imported").find_in_batches(batch_size: BATCH) do |batch|
      batch.each do |note|
        MigrationInquiry.where(id: note.inquiry_id).find_each do |inquiry|
          inquiry.update_columns(internal_notes: note.body)
        end
      end
    end
  end
end
