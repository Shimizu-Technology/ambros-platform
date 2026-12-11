# Slice N3: two more member emails go through the N1a delivery rows and StaffAlertJob (retries, the
# test-site sandbox, an idempotency key): the "Confirm your email" link (subject: the account) and
# the Notify me email (subject: the notify_interests row). Like drawing_winner, the row holds ids
# only, never the address.
class AddMemberEmailsToNotificationDeliveries < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  NAME = "notification_deliveries_alert_kind_check".freeze
  OLD_KINDS = %w[new_inquiry new_application inquiry_assigned drawing_winner].freeze
  NEW_KINDS = (OLD_KINDS + %w[email_confirmation notify_me]).freeze

  def up
    replace_check NEW_KINDS
    # The resend limit counts a member's recent confirmation emails.
    add_index :notification_deliveries, %i[alert_kind subject_id created_at],
              where: "alert_kind IN ('email_confirmation', 'notify_me')",
              name: "index_notification_deliveries_member_emails", if_not_exists: true
  end

  def down
    remove_index :notification_deliveries, name: "index_notification_deliveries_member_emails", if_exists: true
    execute "DELETE FROM notification_deliveries WHERE alert_kind IN ('email_confirmation', 'notify_me')"
    replace_check OLD_KINDS
  end

  private

  # One short transaction swaps the CHECK (never missing), with a lock timeout; validation runs after.
  def replace_check(kinds)
    transaction do
      execute "SET LOCAL lock_timeout = '5s'"
      remove_check_constraint :notification_deliveries, name: NAME, if_exists: true
      add_check_constraint :notification_deliveries, "alert_kind IN (#{kinds.map { |k| "'#{k}'" }.join(', ')})",
                           name: NAME, validate: false
    end
    validate_check_constraint :notification_deliveries, name: NAME
  end
end
