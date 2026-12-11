# Slice D1: the optional "You won" email to a drawing winner goes through the same delivery rows and
# StaffAlertJob as the staff alerts (N1a), so it is retried, sandboxed on the test site and counted
# on the Overview if it fails. The row holds the win's id only, never the member's address.
class AddDrawingWinnerToNotificationDeliveries < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  NAME = "notification_deliveries_alert_kind_check".freeze

  def up
    replace_check "alert_kind IN ('new_inquiry', 'new_application', 'inquiry_assigned', 'drawing_winner')"
  end

  def down
    execute "DELETE FROM notification_deliveries WHERE alert_kind = 'drawing_winner'"
    replace_check "alert_kind IN ('new_inquiry', 'new_application', 'inquiry_assigned')"
  end

  private

  # Each step commits on its own, so a retry after a failure is safe.
  def replace_check(expression)
    remove_check_constraint :notification_deliveries, name: NAME, if_exists: true
    add_check_constraint :notification_deliveries, expression, name: NAME, validate: false
    validate_check_constraint :notification_deliveries, name: NAME
  end
end
