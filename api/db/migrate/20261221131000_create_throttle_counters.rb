class CreateThrottleCounters < ActiveRecord::Migration[8.1]
  def change
    create_table :throttle_counters, id: :string, limit: 64 do |t|
      t.bigint :hits, null: false
      t.datetime :expires_at, null: false, index: true
    end
  end
end
