require "rails_helper"

# LC-01: members never read "raffle". Prize drawings are "Prize drawings" and "drawing entries".
# Covers the API words Current Guam shows members: refusal messages, the catalog's built-in
# category and notices, and the seeded names. Codes and slugs ("raffle_closed", "raffle") stay.
RSpec.describe "Member-visible copy" do
  it "never says raffle in a refusal message" do
    messages = RewardRedemptionError::REFUSALS.values.map(&:last)
    expect(messages.grep(/raffle/i)).to eq([])
  end

  it "never says raffle in the catalog's built-in names and notices" do
    words = RewardCategory::DEFAULTS.map { |row| row[:name] } +
            [ RewardCategory::NEW_ROW[:label], RewardCategory::ALL_ROW[:label],
              RewardItem::RAFFLE_DEMO_NOTICE, RewardItem::ELIGIBILITY_NOTE ]
    expect(words.grep(/raffle/i)).to eq([])
  end

  it "never says raffle in a seeded name, title or alt text" do
    seeds = Rails.root.join("db/seeds.rb").read
    values = seeds.scan(/\b(?:name|title|short_name|label|image_alt|body|summary):\s*"([^"]*)"/).flatten
    expect(values).not_to be_empty
    expect(values.grep(/raffle/i)).to eq([])
  end
end
