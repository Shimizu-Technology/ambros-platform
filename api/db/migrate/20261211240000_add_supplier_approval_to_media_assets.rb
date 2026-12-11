# Slice M-Rights: a supplier photo the supplier approved keeps its source.
#
#   media_assets.supplier_approved_at                   when the approval was recorded
#   media_assets.supplier_approved_by_staff_user_id     who recorded it (the Owner or a marketing lead)
#   media_assets.supplier_approval_note                 how it came in ("AB InBev email 12 Dec, J. Santos")
#
# Until now an approved supplier photo became "We have permission" and lost where it came from.
# Existing rows stay blank: nothing says which of them were supplier photos.
#
# Live-table safety: nullable columns with no default (catalog only), the foreign key added NOT VALID
# (brief lock, no scan) and validated afterwards without blocking writes, the index built
# CONCURRENTLY. No DDL transaction, and every step is idempotent, so a retried deploy is safe.
class AddSupplierApprovalToMediaAssets < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  def up
    add_column :media_assets, :supplier_approved_at, :datetime unless column_exists?(:media_assets, :supplier_approved_at)
    unless column_exists?(:media_assets, :supplier_approved_by_staff_user_id)
      add_column :media_assets, :supplier_approved_by_staff_user_id, :bigint
    end
    add_column :media_assets, :supplier_approval_note, :string unless column_exists?(:media_assets, :supplier_approval_note)

    unless foreign_key_exists?(:media_assets, :staff_users, column: :supplier_approved_by_staff_user_id)
      add_foreign_key :media_assets, :staff_users, column: :supplier_approved_by_staff_user_id, on_delete: :nullify,
                                                   validate: false
    end
    validate_foreign_key :media_assets, :staff_users, column: :supplier_approved_by_staff_user_id
    add_index :media_assets, :supplier_approved_by_staff_user_id, if_not_exists: true, algorithm: :concurrently
  end

  def down
    remove_index :media_assets, :supplier_approved_by_staff_user_id, if_exists: true, algorithm: :concurrently
    if foreign_key_exists?(:media_assets, :staff_users, column: :supplier_approved_by_staff_user_id)
      remove_foreign_key :media_assets, column: :supplier_approved_by_staff_user_id
    end
    %i[supplier_approval_note supplier_approved_by_staff_user_id supplier_approved_at].each do |column|
      remove_column :media_assets, column if column_exists?(:media_assets, column)
    end
  end
end
