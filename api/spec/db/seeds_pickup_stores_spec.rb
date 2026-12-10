require "rails_helper"

# p2.06 seeds: the synthetic stores are flagged as samples, and the sample pickup fields are set
# only when a fixture row is created (or, once, for a fixture row that predates the flag). An
# existing store is never rewritten from what its field values happen to be.
RSpec.describe "db/seeds.rb pickup stores" do
  def run_seeds
    load Rails.root.join("db/seeds.rb")
  end

  it "leaves a flagged store alone on rerun, even after staff restore every column default" do
    run_seeds
    store = PickupStore.find_by!(slug: "guam-dededo-north")
    expect(store.is_sample).to be(true)
    store.update!(address: nil, hours_text: nil, sort_order: 0, pickup_weekdays: [ 1, 2, 3, 4, 5, 6 ])

    run_seeds

    expect(store.reload).to have_attributes(address: nil, hours_text: nil, sort_order: 0,
                                            pickup_weekdays: [ 1, 2, 3, 4, 5, 6 ])
  end

  # A row written before the NOT VALID name check existed (the old loader had no limit). DDL is
  # transactional, so the example's transaction restores the constraint.
  it "skips a legacy fixture row with an over-long name with a fix-it message, and seeding carries on" do
    legacy = PickupStore.find_or_create_by!(slug: "guam-yigo-north") { |s| s.name = "Yigo Pickup Point"; s.village = "Yigo" }
    long = "Y" * 121
    connection = ActiveRecord::Base.connection
    connection.execute("ALTER TABLE pickup_stores DROP CONSTRAINT pickup_stores_name_length")
    legacy.update_columns(is_sample: false, name: long, address: nil, hours_text: "Custom hours")
    connection.execute("ALTER TABLE pickup_stores ADD CONSTRAINT pickup_stores_name_length " \
                       "CHECK (char_length(name) BETWEEN 1 AND 120) NOT VALID")

    expect { run_seeds }.to output(/guam-yigo-north skipped: its name is over 120 characters/).to_stdout

    expect(legacy.reload).to have_attributes(name: long, hours_text: "Custom hours", address: nil)
    expect(PickupStore.find_by!(slug: "guam-dededo-north").is_sample).to be(true)
  end

  it "flags a pre-p2.06 fixture row once, filling only its blank fields" do
    legacy = PickupStore.find_or_create_by!(slug: "guam-tamuning-central") { |s| s.name = "Tamuning Pickup Point"; s.village = "Tamuning" }
    legacy.update_columns(is_sample: false, address: nil, hours_text: "Custom hours", pickup_weekdays: [ 2 ], sort_order: 0)

    run_seeds

    expect(legacy.reload).to have_attributes(is_sample: true, hours_text: "Custom hours", pickup_weekdays: [ 2 ])
    expect(legacy.address).to start_with("Sample address")
  end
end
