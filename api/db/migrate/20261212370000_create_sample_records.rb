# The sample-data registry (2026-12-12). preview:demo_refresh tags each sample record it makes in a
# table with no is_sample column (the sample member, its QR test batch) with one row here, and
# sample_data:clear removes exactly the tagged records at go-live. Additive: no existing table
# changes, and down drops only this table.
class CreateSampleRecords < ActiveRecord::Migration[8.1]
  def change
    create_table :sample_records do |t|
      t.string :record_type, null: false
      t.bigint :record_id, null: false
      t.datetime :created_at, null: false
    end
    add_index :sample_records, %i[record_type record_id], unique: true
  end
end
