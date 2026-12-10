# Slice R6: a handed-over (fulfilled) pickup must record when the 21+ photo ID was checked.
#
# The CHECK reward_redemptions_fulfilled_id_checked (status <> 'fulfilled' OR id_checked_at IS NOT
# NULL) was added NOT VALID in 20261211040000, so every new write is already checked; this
# validates the rows written before it. VALIDATE CONSTRAINT takes only a SHARE UPDATE EXCLUSIVE
# lock: reads and writes on the live table carry on while it scans. lock_timeout keeps it from
# queueing behind a long transaction (and everything else from queueing behind it).
#
# The existing rows are counted first. If any fulfilled row has no ID check recorded, the migration
# fails the deploy with the count and the query to find them, rather than being recorded as done
# while the constraint stays NOT VALID. Nothing is backfilled: an ID check nobody recorded must
# never be made up. Before merging, confirm the count is zero on preview (see the PR's ops step).
#
# The staff column (id_checked_by_staff_user_id) stays out of the CHECK on purpose: its foreign key
# is ON DELETE SET NULL, so removing a staff account must not break their past hand-overs.
class ValidateRewardRedemptionsFulfilledIdChecked < ActiveRecord::Migration[8.1]
  CONSTRAINT = "reward_redemptions_fulfilled_id_checked".freeze
  CHECK_SQL = "status <> 'fulfilled' OR id_checked_at IS NOT NULL".freeze
  BAD_ROWS_SQL = "SELECT count(*) FROM reward_redemptions WHERE status = 'fulfilled' AND id_checked_at IS NULL".freeze

  def up
    execute "SET LOCAL lock_timeout = '5s'"
    add_check_constraint :reward_redemptions, CHECK_SQL, name: CONSTRAINT, validate: false unless constraint_exists?
    return if validated?

    missing = select_value(BAD_ROWS_SQL).to_i
    if missing.positive?
      raise "#{missing} handed-over pickup(s) have no ID check recorded, so #{CONSTRAINT} can't be " \
            "validated. Find them with: #{BAD_ROWS_SQL.sub("count(*)", "id, confirmation_code, updated_at")}. " \
            "Fix or remove those rows by hand (never invent an ID check), then deploy again."
    end

    execute "ALTER TABLE reward_redemptions VALIDATE CONSTRAINT #{CONSTRAINT}"
  end

  # Back to NOT VALID, as 20261211040000 left it.
  def down
    execute "SET LOCAL lock_timeout = '5s'"
    return unless constraint_exists?

    remove_check_constraint :reward_redemptions, name: CONSTRAINT
    add_check_constraint :reward_redemptions, CHECK_SQL, name: CONSTRAINT, validate: false
  end

  private

  def constraint_row
    select_one(<<~SQL.squish)
      SELECT convalidated FROM pg_constraint
      WHERE conrelid = 'public.reward_redemptions'::regclass AND conname = #{quote(CONSTRAINT)}
    SQL
  end

  def constraint_exists?
    constraint_row.present?
  end

  def validated?
    constraint_row&.fetch("convalidated") == true
  end
end
