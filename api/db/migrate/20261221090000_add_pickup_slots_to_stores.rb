class AddPickupSlotsToStores < ActiveRecord::Migration[8.1]
  # Commit the short DDL locks before scanning either table. Each phase can be retried.
  disable_ddl_transaction!

  LEGACY_SLOTS = [
    { start: "10:00", end: "12:00" }, { start: "13:00", end: "15:00" }, { start: "16:00", end: "18:00" }
  ].freeze
  WINDOW_CHECK = "reward_redemptions_valid_window".freeze
  SLOT_CHECK = "pickup_stores_valid_slots".freeze
  LEGACY_CHECK = "pickup_window IS NULL OR pickup_window IN ('am', 'mid', 'pm')".freeze

  def up
    phase do
      next if column_exists?(:pickup_stores, :pickup_slots)

      add_column :pickup_stores, :pickup_slots, :jsonb, default: LEGACY_SLOTS, null: false
      add_check_constraint :pickup_stores, "jsonb_typeof(pickup_slots) = 'array' AND jsonb_array_length(pickup_slots) BETWEEN 1 AND 12",
                           name: SLOT_CHECK, validate: false
    end
    phase do
      next if connection.check_constraints(:pickup_stores).find { |check| check.name == SLOT_CHECK }&.validated?

      # Convert only known pickup notices. Leave other stores on their original three choices.
      { "10 AM – 12 PM" => [ "10:00", "12:00" ], "1 – 3 PM" => [ "13:00", "15:00" ],
        "2 – 4 PM" => [ "14:00", "16:00" ], "4 – 6 PM" => [ "16:00", "18:00" ] }.each do |label, (from, to)|
        slots = [ { start: from, end: to } ].to_json
        execute "UPDATE pickup_stores SET pickup_slots = #{connection.quote(slots)} WHERE hours_text = #{connection.quote("Pickups #{label}")}"
      end
      validate_check_constraint :pickup_stores, name: SLOT_CHECK
    end

    clock = "([01][0-9]|2[0-3])[0-5][0-9]"
    replace_window_check("#{LEGACY_CHECK} OR (pickup_window ~ '^#{clock}-#{clock}$' AND left(pickup_window, 4) < right(pickup_window, 4))")
  end

  def down
    replace_window_check(LEGACY_CHECK, rollback: true)
  end

  private

  def replace_window_check(expression, rollback: false)
    pending = "#{WINDOW_CHECK}_#{rollback ? 'legacy' : 'expanded'}"
    phase do
      execute "LOCK TABLE pickup_stores IN ACCESS SHARE MODE" if rollback
      add_check_constraint :reward_redemptions, expression, name: pending, validate: false, if_not_exists: true
    end
    phase { validate_check_constraint :reward_redemptions, name: pending }
    phase do
      # Bookings lock the store first. Take the same order for the final swap.
      remove_column :pickup_stores, :pickup_slots, if_exists: true if rollback
      remove_check_constraint :reward_redemptions, name: WINDOW_CHECK
      execute "ALTER TABLE reward_redemptions RENAME CONSTRAINT #{pending} TO #{WINDOW_CHECK}"
    end
  rescue ActiveRecord::StatementInvalid
    # A failed rollback must not leave a NOT VALID legacy check blocking new custom bookings.
    phase { remove_check_constraint :reward_redemptions, name: pending, if_exists: true }
    raise
  end

  def phase
    connection.transaction(requires_new: true) do
      execute "SET LOCAL lock_timeout = '5s'"
      execute "SET LOCAL statement_timeout = '60s'"
      yield
    end
  end
end
