# Slice R6: a handed-over (fulfilled) pickup must record when the 21+ photo ID was checked.
#
# The CHECK reward_redemptions_fulfilled_id_checked (status <> 'fulfilled' OR id_checked_at IS NOT
# NULL) was added NOT VALID in 20261211040000, so every new write is already checked; this
# validates the rows written before it. VALIDATE CONSTRAINT takes only a SHARE UPDATE EXCLUSIVE
# lock: reads and writes on the live table carry on while it scans.
#
# The existing rows are counted first. If any fulfilled row has no ID check recorded (a hand-edited
# preview row, say), the migration says so and leaves the constraint NOT VALID instead of failing
# the deploy: new writes stay checked, and the next run validates once those rows are fixed. Nothing
# is backfilled, because an ID check nobody recorded must never be made up.
#
# The staff column (id_checked_by_staff_user_id) stays out of the CHECK on purpose: its foreign key
# is ON DELETE SET NULL, so removing a staff account must not break their past hand-overs.
class ValidateRewardRedemptionsFulfilledIdChecked < ActiveRecord::Migration[8.1]
  CONSTRAINT = "reward_redemptions_fulfilled_id_checked".freeze

  def up
    unless constraint_exists?
      add_check_constraint :reward_redemptions, "status <> 'fulfilled' OR id_checked_at IS NOT NULL",
                           name: CONSTRAINT, validate: false
    end
    return if validated?

    missing = select_value(<<~SQL.squish).to_i
      SELECT count(*) FROM reward_redemptions WHERE status = 'fulfilled' AND id_checked_at IS NULL
    SQL
    if missing.positive?
      say "#{missing} handed-over pickup(s) have no ID check recorded; #{CONSTRAINT} stays NOT VALID " \
          "(new writes are still checked). Fix those rows, then run this migration again."
      return
    end

    execute "SET LOCAL lock_timeout = '5s'"
    execute "ALTER TABLE reward_redemptions VALIDATE CONSTRAINT #{CONSTRAINT}"
  end

  # Back to NOT VALID, as 20261211040000 left it.
  def down
    return unless constraint_exists?

    remove_check_constraint :reward_redemptions, name: CONSTRAINT
    add_check_constraint :reward_redemptions, "status <> 'fulfilled' OR id_checked_at IS NOT NULL",
                         name: CONSTRAINT, validate: false
  end

  private

  def constraint_exists?
    select_value("SELECT 1 FROM pg_constraint WHERE conname = #{quote(CONSTRAINT)}").present?
  end

  def validated?
    select_value("SELECT convalidated FROM pg_constraint WHERE conname = #{quote(CONSTRAINT)}") == true
  end
end
