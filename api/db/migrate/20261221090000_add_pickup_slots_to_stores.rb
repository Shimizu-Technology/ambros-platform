class AddPickupSlotsToStores < ActiveRecord::Migration[8.1]
  LEGACY_SLOTS = [
    { start: "10:00", end: "12:00" }, { start: "13:00", end: "15:00" }, { start: "16:00", end: "18:00" }
  ].freeze
  WINDOW_CHECK = "reward_redemptions_valid_window".freeze
  LEGACY_CHECK = "pickup_window IS NULL OR pickup_window IN ('am', 'mid', 'pm')".freeze

  def up
    limit_lock_wait
    add_column :pickup_stores, :pickup_slots, :jsonb, default: LEGACY_SLOTS, null: false
    add_check_constraint :pickup_stores, "jsonb_typeof(pickup_slots) = 'array' AND jsonb_array_length(pickup_slots) BETWEEN 1 AND 12",
                         name: "pickup_stores_valid_slots"
    # Only convert exact legacy pickup notices. Other stores keep the three previously
    # bookable choices until staff set their hours. Never rewrite a booked redemption.
    { "10 AM – 12 PM" => [ "10:00", "12:00" ], "1 – 3 PM" => [ "13:00", "15:00" ],
      "2 – 4 PM" => [ "14:00", "16:00" ], "4 – 6 PM" => [ "16:00", "18:00" ] }.each do |label, (from, to)|
      slots = [ { start: from, end: to } ].to_json
      execute "UPDATE pickup_stores SET pickup_slots = #{connection.quote(slots)} WHERE hours_text = #{connection.quote("Pickups #{label}")}"
    end

    remove_check_constraint :reward_redemptions, name: WINDOW_CHECK
    clock = "([01][0-9]|2[0-3])[0-5][0-9]"
    add_check_constraint :reward_redemptions,
                         "#{LEGACY_CHECK} OR (pickup_window ~ '^#{clock}-#{clock}$' AND left(pickup_window, 4) < right(pickup_window, 4))",
                         name: WINDOW_CHECK
  end

  def down
    limit_lock_wait
    # Restoring the original constraint first makes rollback fail atomically if any
    # custom bookings exist. Never relabel or discard a member's reservation.
    remove_check_constraint :reward_redemptions, name: WINDOW_CHECK
    add_check_constraint :reward_redemptions, LEGACY_CHECK, name: WINDOW_CHECK
    remove_column :pickup_stores, :pickup_slots
  end

  private

  def limit_lock_wait
    execute "SET LOCAL lock_timeout = '5s'"
    execute "SET LOCAL statement_timeout = '60s'"
  end
end
