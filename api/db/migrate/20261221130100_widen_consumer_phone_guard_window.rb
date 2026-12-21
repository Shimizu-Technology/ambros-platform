# SMS sign-in: a texted number keeps up to ConsumerPhoneGuard::SMS_DAILY_SEND_LIMIT (10) request
# times for its daily cap, like an email address (consumer_email_guards_window_sizes). The old
# limit of 3 only fit the 15-minute window.
#
# Live-table safety: widening only, so every existing row (3 or fewer) already passes. The new check
# is added NOT VALID (no scan under the ACCESS EXCLUSIVE lock) and then validated, which takes only a
# SHARE UPDATE EXCLUSIVE lock. consumer_phone_guards is small (one row per number that asked for a
# code in the last week).
class WidenConsumerPhoneGuardWindow < ActiveRecord::Migration[8.1]
  def up
    execute <<~SQL.squish
      ALTER TABLE consumer_phone_guards DROP CONSTRAINT consumer_phone_guards_window_sizes;
      ALTER TABLE consumer_phone_guards ADD CONSTRAINT consumer_phone_guards_window_sizes
        CHECK (cardinality(otp_request_times) <= 10 AND cardinality(failed_attempt_times) <= 5) NOT VALID;
      ALTER TABLE consumer_phone_guards VALIDATE CONSTRAINT consumer_phone_guards_window_sizes;
    SQL
  end

  def down
    execute <<~SQL.squish
      UPDATE consumer_phone_guards SET otp_request_times = otp_request_times[cardinality(otp_request_times) - 2:]
        WHERE cardinality(otp_request_times) > 3;
      ALTER TABLE consumer_phone_guards DROP CONSTRAINT consumer_phone_guards_window_sizes;
      ALTER TABLE consumer_phone_guards ADD CONSTRAINT consumer_phone_guards_window_sizes
        CHECK (cardinality(otp_request_times) <= 3 AND cardinality(failed_attempt_times) <= 5);
    SQL
  end
end
