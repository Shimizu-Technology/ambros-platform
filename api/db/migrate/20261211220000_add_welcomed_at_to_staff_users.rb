# Slice SI1: a short welcome card on a new staff member's first visit.
#
#   staff_users.welcomed_at   when /admin/me first told the admin to show the welcome card
#
# /admin/me answers `first_sign_in: true` once, while this is blank, and stamps it in the same
# request. Staff who have already signed in are stamped now, so only people signing in for the
# first time after deploy see the card.
#
# Live-table safety: one nullable column with no default (catalog only), then a backfill in
# batches. No DDL transaction, and both steps are idempotent, so a retried deploy is safe.
class AddWelcomedAtToStaffUsers < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  def up
    add_column :staff_users, :welcomed_at, :datetime, if_not_exists: true

    StaffUserRow.reset_column_information
    StaffUserRow.where(welcomed_at: nil).where.not(clerk_user_id: nil).in_batches(of: 500) do |batch|
      batch.update_all("welcomed_at = COALESCE(updated_at, NOW())")
    end
  end

  def down
    remove_column :staff_users, :welcomed_at, if_exists: true
  end

  class StaffUserRow < ActiveRecord::Base
    self.table_name = "staff_users"
  end
end
