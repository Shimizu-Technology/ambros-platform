# SMS sign-in: a texted number keeps up to OTP_PHONE_DAILY_SEND_LIMIT request times for its daily
# cap (default 10, at most ConsumerPhoneGuard::MAX_DAILY_SEND_LIMIT = 50). The old limit of 3 only
# fit the 15-minute window.
#
# Live-table safety: widening only, so every existing row (3 or fewer) already passes. Outside one
# migration transaction (disable_ddl_transaction!), so the locks don't pile up:
#   1. Drop the old check and add the new one NOT VALID, together in a short transaction (no table
#      scan, so the ACCESS EXCLUSIVE lock lasts only for the catalog change, and there is never a
#      moment with no check at all).
#   2. VALIDATE in its own transaction, which scans under SHARE UPDATE EXCLUSIVE only: reads and writes
#      carry on. consumer_phone_guards is small (one row per number that asked for a code in the
#      last week).
class WidenConsumerPhoneGuardWindow < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  def up
    with_lock_timeout { replace_check!(50) }
    validate_check!
  end

  def down
    with_lock_timeout do
      execute <<~SQL.squish
        UPDATE consumer_phone_guards SET otp_request_times = otp_request_times[cardinality(otp_request_times) - 2:]
          WHERE cardinality(otp_request_times) > 3
      SQL
      replace_check!(3)
    end
    validate_check!
  end

  private

  def with_lock_timeout
    transaction do
      execute "SET LOCAL lock_timeout = '3s'"
      yield
    end
  end

  def validate_check!
    with_lock_timeout do
      execute "ALTER TABLE consumer_phone_guards VALIDATE CONSTRAINT consumer_phone_guards_window_sizes"
    end
  end

  # Call inside a transaction, so the table is never without the check.
  def replace_check!(max_requests)
    execute "ALTER TABLE consumer_phone_guards DROP CONSTRAINT consumer_phone_guards_window_sizes"
    execute <<~SQL.squish
      ALTER TABLE consumer_phone_guards ADD CONSTRAINT consumer_phone_guards_window_sizes
        CHECK (cardinality(otp_request_times) <= #{Integer(max_requests)} AND cardinality(failed_attempt_times) <= 5) NOT VALID
    SQL
  end
end
