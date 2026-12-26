require "rails_helper"
require Rails.root.join("db/migrate/20261226090000_add_no_alcohol_served_to_curated_events")

RSpec.describe AddNoAlcoholServedToCuratedEvents do
  it "rolls back and adds a nullable boolean without a default on existing rows" do
    connection = ActiveRecord::Base.connection
    ActiveRecord::Migration.suppress_messages do
      described_class.new.migrate(:down)
      expect(connection.column_exists?(:curated_events, :no_alcohol_served)).to be(false)
      described_class.new.migrate(:up)
    end

    column = connection.columns(:curated_events).find { |c| c.name == "no_alcohol_served" }
    expect(column).to have_attributes(type: :boolean, null: true, default: nil)
    expect(connection.select_value("SELECT COUNT(no_alcohol_served) FROM curated_events")).to eq(0)
  ensure
    connection.clear_cache!
  end
end
