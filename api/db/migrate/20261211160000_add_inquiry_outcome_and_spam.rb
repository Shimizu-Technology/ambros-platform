# Slice I1 (Inquiries rebuilt): a "spam" status that leaves the counts, a closing outcome when an
# inquiry is closed, and a new staff alert kind for "an inquiry was given to you".
#
#   inquiries.status           new | assigned | closed | spam
#   inquiries.closing_outcome  done | approved | declined | referred, set only when closed
#                              (approved and declined are for sponsorships; the model checks that)
#   notification_deliveries.alert_kind  adds inquiry_assigned
#
# Live-table safety: the new column is nullable with no default (a catalog-only change). The new
# CHECKs are added NOT VALID (a brief lock, no table scan) and validated afterwards, which scans
# without blocking reads or writes. The backfills touch only the rows that need it, in batches.
#
# Data changes on the way up:
# - every closed inquiry gets the outcome "done" (it was closed before outcomes existed);
# - an inquiry marked "new" that has someone assigned moves to "assigned", and one marked
#   "assigned" with nobody assigned goes back to "new" (the pair the model now enforces).
# None of these touch updated_at, so the next migration dates imported notes by the real last edit.
# The way down puts spam back to closed and drops the outcome. The status/assignee fix is not
# undone: it can't know the earlier mismatched state, and the old code accepts the fixed rows.
class AddInquiryOutcomeAndSpam < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  BATCH = 500
  OUTCOMES_SQL = "'done', 'approved', 'declined', 'referred'".freeze

  def up
    add_column :inquiries, :closing_outcome, :string unless column_exists?(:inquiries, :closing_outcome)

    replace_check :inquiries, "inquiries_valid_status",
                  "status IN ('new', 'assigned', 'closed', 'spam')"

    backfill "UPDATE inquiries SET closing_outcome = 'done' WHERE status = 'closed' AND closing_outcome IS NULL"
    backfill "UPDATE inquiries SET status = 'assigned' " \
             "WHERE status = 'new' AND assigned_to_staff_user_id IS NOT NULL"
    backfill "UPDATE inquiries SET status = 'new' " \
             "WHERE status = 'assigned' AND assigned_to_staff_user_id IS NULL"

    # Only the allowed words here. "An outcome only when closed" lives in the model, so the
    # code still running during the deploy (which doesn't know this column) can't trip it.
    replace_check :inquiries, "inquiries_closing_outcome",
                  "closing_outcome IS NULL OR closing_outcome IN (#{OUTCOMES_SQL})"

    replace_check :notification_deliveries, "notification_deliveries_alert_kind_check",
                  "alert_kind IN ('new_inquiry', 'new_application', 'inquiry_assigned')"
  end

  def down
    execute "DELETE FROM notification_deliveries WHERE alert_kind = 'inquiry_assigned'"
    replace_check :notification_deliveries, "notification_deliveries_alert_kind_check",
                  "alert_kind IN ('new_inquiry', 'new_application')"

    remove_check_constraint :inquiries, name: "inquiries_closing_outcome", if_exists: true
    backfill "UPDATE inquiries SET status = 'closed' WHERE status = 'spam'"
    replace_check :inquiries, "inquiries_valid_status", "status IN ('new', 'assigned', 'closed')"
    remove_column :inquiries, :closing_outcome if column_exists?(:inquiries, :closing_outcome)
  end

  private

  # Drop the old CHECK (if any) and add the new one NOT VALID, then validate it without blocking
  # writes. Each step commits on its own (no DDL transaction), so a retry after a failure is safe.
  def replace_check(table, name, expression)
    remove_check_constraint table, name: name, if_exists: true
    add_check_constraint table, expression, name: name, validate: false
    validate_check_constraint table, name: name
  end

  # Runs an UPDATE on at most BATCH rows at a time until nothing is left, so no single statement
  # holds row locks on the whole table.
  def backfill(sql)
    match = sql.match(/\AUPDATE (\w+) SET (.+) WHERE (.+)\z/m)
    table, assignments, condition = match.captures
    loop do
      count = exec_update(<<~SQL.squish)
        UPDATE #{table} SET #{assignments}
        WHERE id IN (SELECT id FROM #{table} WHERE #{condition} LIMIT #{BATCH})
      SQL
      break if count.zero?
    end
  end
end
