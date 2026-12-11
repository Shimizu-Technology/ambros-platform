# Slice Q6, production QR runs: a batch can now hold up to 5,000 cards, and its card file (a PDF to
# print in house, or a CSV for a print company) is built by RewardQrPrintJob into the private bucket
# instead of the create response. The file can be downloaded once, through a short-lived signed
# link, and is deleted after that download or after 24 hours, whichever comes first.
#
# - print_format: pdf or csv, chosen when the batch is created.
# - print_status: queued (the job hasn't built it yet), ready (in the bucket, not downloaded),
#   downloaded, deleted (never downloaded: 24 hours passed or the batch was voided) or failed.
#   Batches made before this slice handed their PDF over at creation, so they are "downloaded".
#   The column default stays "downloaded" for good: during the deploy the old code (which hands the
#   PDF over in the create response) may still make batches, and those must not wait for a job
#   that never comes. The new code always passes "queued" (and the model defaults to it).
# - A PDF holds at most 1,000 cards (it is built in the 512 MB web process); a print-company CSV
#   up to 5,000.
# - note: where the batch went ("Harmon warehouse, 12-pack run, pallet 3").
# - pdf_generated_at is set when the job builds the file, so it is empty while queued.
#
# reward_qr_batches is small (one row per print run), so the checks are added and validated in
# this one migration; lock_timeout keeps it from queueing behind a long transaction.
class AddPrintRunsToRewardQrBatches < ActiveRecord::Migration[8.1]
  def up
    execute "SET LOCAL lock_timeout = '5s'"

    add_column :reward_qr_batches, :note, :text
    add_column :reward_qr_batches, :print_format, :string, null: false, default: "pdf"
    add_column :reward_qr_batches, :print_status, :string, null: false, default: "downloaded"
    add_column :reward_qr_batches, :print_storage_key, :string
    add_column :reward_qr_batches, :print_file_expires_at, :datetime
    add_column :reward_qr_batches, :print_downloaded_at, :datetime
    add_reference :reward_qr_batches, :print_downloaded_by_staff_user,
                  foreign_key: { to_table: :staff_users, on_delete: :nullify }, index: true
    add_column :reward_qr_batches, :print_deleted_at, :datetime
    change_column_null :reward_qr_batches, :pdf_generated_at, true

    remove_check_constraint :reward_qr_batches, name: "reward_qr_batches_codes_count_range"
    add_check_constraint :reward_qr_batches, "codes_count >= 1 AND codes_count <= 5000",
                         name: "reward_qr_batches_codes_count_range"
    add_check_constraint :reward_qr_batches, "print_format <> 'pdf' OR codes_count <= 1000",
                         name: "reward_qr_batches_pdf_codes_count"
    add_check_constraint :reward_qr_batches, "char_length(note) <= 500", name: "reward_qr_batches_note_length"
    add_check_constraint :reward_qr_batches, "print_format IN ('pdf', 'csv')", name: "reward_qr_batches_print_format"
    add_check_constraint :reward_qr_batches,
                         "print_status IN ('queued', 'ready', 'downloaded', 'deleted', 'failed')",
                         name: "reward_qr_batches_print_status"
    # A ready file has its key and its 24-hour deadline; a file that is gone has no key.
    add_check_constraint :reward_qr_batches,
                         "print_status <> 'ready' OR (print_storage_key IS NOT NULL AND print_file_expires_at IS NOT NULL " \
                         "AND pdf_generated_at IS NOT NULL)",
                         name: "reward_qr_batches_ready_file_shape"
    add_check_constraint :reward_qr_batches,
                         "print_status NOT IN ('queued', 'failed') OR print_storage_key IS NULL",
                         name: "reward_qr_batches_unbuilt_file_shape"

    add_index :reward_qr_batches, :print_status, where: "print_storage_key IS NOT NULL",
                                                 name: "index_reward_qr_batches_with_print_file"
  end

  def down
    execute "SET LOCAL lock_timeout = '5s'"

    remove_index :reward_qr_batches, name: "index_reward_qr_batches_with_print_file"
    %w[unbuilt_file_shape ready_file_shape print_status print_format note_length pdf_codes_count].each do |name|
      remove_check_constraint :reward_qr_batches, name: "reward_qr_batches_#{name}"
    end
    remove_check_constraint :reward_qr_batches, name: "reward_qr_batches_codes_count_range"
    add_check_constraint :reward_qr_batches, "codes_count >= 1 AND codes_count <= 500",
                         name: "reward_qr_batches_codes_count_range", validate: false
    execute "UPDATE reward_qr_batches SET pdf_generated_at = created_at WHERE pdf_generated_at IS NULL"
    change_column_null :reward_qr_batches, :pdf_generated_at, false
    remove_reference :reward_qr_batches, :print_downloaded_by_staff_user, foreign_key: { to_table: :staff_users }
    remove_column :reward_qr_batches, :print_deleted_at
    remove_column :reward_qr_batches, :print_downloaded_at
    remove_column :reward_qr_batches, :print_file_expires_at
    remove_column :reward_qr_batches, :print_storage_key
    remove_column :reward_qr_batches, :print_status
    remove_column :reward_qr_batches, :print_format
    remove_column :reward_qr_batches, :note
  end
end
