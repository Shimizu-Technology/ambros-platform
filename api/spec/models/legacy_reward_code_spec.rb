require "rails_helper"

RSpec.describe LegacyRewardCode do
  it "validates every configured expression at boot with a tight per-pattern timeout" do
    patterns = JSON.parse(Rails.root.join("config/legacy_reward_patterns.json").read)
    expect(patterns).not_to be_empty
    patterns.each { |pattern| expect(described_class.compile(pattern).timeout).to eq(0.01) }
  end

  it "rejects nested repeats, backreferences, lookarounds and excessive lengths" do
    [ "(a+)+", "[a-z]{2}{3}", "(a)\\1", "(?=a)a", "(?<!b)a", "a" * 129, "a{129}", "a{99}b{99}" ].each do |source|
      expect { described_class.compile("code" => source) }.to raise_error(ArgumentError)
    end
  end
end
