# Slice M-Rights: a supplier photo the supplier approved keeps its source.
#
#   media_assets.supplier_approved_at                   when the approval was recorded
#   media_assets.supplier_approved_by_staff_user_id     who recorded it (the Owner or a marketing lead)
#   media_assets.supplier_approval_note                 how it came in ("AB InBev email 12 Dec, J. Santos")
#
# Until now an approved supplier photo became "We have permission" and lost where it came from.
# Existing rows stay blank: nothing says which of them were supplier photos.
#
# Live-table safety:
# - The three nullable columns with no default go in one ALTER (catalog only, no rewrite).
# - The foreign key is added NOT VALID (brief lock, no scan), then validated without blocking writes.
# - The index is built CONCURRENTLY. A failed concurrent build (a cancelled deploy, a lock timeout)
#   leaves an INVALID index that IF NOT EXISTS would skip on the retry, so it's dropped and built again.
# - lock_timeout keeps each ALTER from queueing behind a long transaction on this live table. It's
#   set for the session (this migration runs outside a transaction, for the concurrent index) and
#   reset afterwards.
# Every step is idempotent, so a retried deploy is safe.
class AddSupplierApprovalToMediaAssets < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  INDEX = "index_media_assets_on_supplier_approved_by_staff_user_id".freeze

  def up
    execute "SET lock_timeout = '5s'"
    unless column_exists?(:media_assets, :supplier_approved_at)
      change_table :media_assets, bulk: true do |t|
        t.datetime :supplier_approved_at
        t.bigint :supplier_approved_by_staff_user_id
        t.string :supplier_approval_note
      end
    end

    unless foreign_key_exists?(:media_assets, :staff_users, column: :supplier_approved_by_staff_user_id)
      add_foreign_key :media_assets, :staff_users, column: :supplier_approved_by_staff_user_id, on_delete: :nullify,
                                                   validate: false
    end
    validate_foreign_key :media_assets, :staff_users, column: :supplier_approved_by_staff_user_id

    execute "DROP INDEX CONCURRENTLY IF EXISTS public.#{INDEX}" if invalid_index?
    add_index :media_assets, :supplier_approved_by_staff_user_id, name: INDEX, if_not_exists: true, algorithm: :concurrently
  ensure
    execute "RESET lock_timeout"
  end

  def down
    execute "SET lock_timeout = '5s'"
    execute "DROP INDEX CONCURRENTLY IF EXISTS public.#{INDEX}"
    if foreign_key_exists?(:media_assets, :staff_users, column: :supplier_approved_by_staff_user_id)
      remove_foreign_key :media_assets, column: :supplier_approved_by_staff_user_id
    end
    if column_exists?(:media_assets, :supplier_approved_at)
      change_table :media_assets, bulk: true do |t|
        t.remove :supplier_approval_note, :supplier_approved_by_staff_user_id, :supplier_approved_at
      end
    end
  ensure
    execute "RESET lock_timeout"
  end

  private

  def invalid_index?
    select_value(<<~SQL.squish).present?
      SELECT 1 FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = #{quote(INDEX)} AND NOT i.indisvalid
    SQL
  end
end
