# Slice I1: inquiry notes become an append-only timeline. Before this, notes were one encrypted
# box (inquiries.internal_notes) that the last person to save overwrote.
#
# inquiry_notes: one row per note, with its author and time. The body is encrypted the same way
# the old column was. Rows are never edited: a trigger refuses UPDATE, so two staff adding notes
# at once both keep theirs. Deleting the inquiry (the preview clean-up) deletes its notes.
#
# Data move: each non-blank internal_notes becomes that inquiry's first note (source "imported",
# no author, dated when the inquiry was last updated), and the old column is cleared. The column
# itself stays for one release so code still running during the deploy can't fail on it; a later
# PR drops it.
#
# Reversible: the way down copies each imported note back into internal_notes, then drops the
# table. Notes added after this migration are lost on the way down (there was nowhere to keep
# more than one).
class CreateInquiryNotes < ActiveRecord::Migration[8.1]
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
    create_table :inquiry_notes do |t|
      t.references :inquiry, null: false, foreign_key: { on_delete: :cascade }, index: false
      t.references :author_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
      t.text :body, null: false
      t.string :source, null: false, default: "staff"
      t.datetime :created_at, null: false
    end
    add_index :inquiry_notes, %i[inquiry_id created_at id]
    add_check_constraint :inquiry_notes, "source IN ('staff', 'imported')", name: "inquiry_notes_source_check"

    execute <<~SQL
      CREATE FUNCTION inquiry_notes_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'inquiry notes cannot be changed once added';
      END;
      $$;
      CREATE TRIGGER inquiry_notes_no_update BEFORE UPDATE ON inquiry_notes
        FOR EACH ROW EXECUTE FUNCTION inquiry_notes_append_only();
    SQL

    move_notes_into_table
  end

  def down
    move_notes_back
    execute "DROP TRIGGER IF EXISTS inquiry_notes_no_update ON inquiry_notes"
    execute "DROP FUNCTION IF EXISTS inquiry_notes_append_only()"
    drop_table :inquiry_notes
  end

  private

  def move_notes_into_table
    [ MigrationInquiry, MigrationNote ].each(&:reset_column_information)
    MigrationInquiry.where("internal_notes IS NOT NULL").select(:id, :internal_notes, :updated_at)
                    .find_in_batches(batch_size: BATCH) do |batch|
      batch.each do |inquiry|
        text = inquiry.internal_notes.to_s.strip
        transaction do
          if text.present?
            MigrationNote.create!(inquiry_id: inquiry.id, body: text, source: "imported",
                                  created_at: inquiry.updated_at)
          end
          # update_columns: no callbacks, and updated_at stays as it was.
          inquiry.update_columns(internal_notes: nil)
        end
      end
    end
  end

  def move_notes_back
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
