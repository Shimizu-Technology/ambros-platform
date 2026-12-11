require "rails_helper"

# Slice N3: the sender on every email to a Rewards member.
RSpec.describe MemberEmail do
  describe ".from_address" do
    it "uses MEMBER_EMAIL_FROM, trimmed" do
      expect(described_class.from_address(env: { "MEMBER_EMAIL_FROM" => "  Current Guam <rewards@example.test> " }))
        .to eq("Current Guam <rewards@example.test>")
    end

    it "falls back to Current Guam when it's unset, empty or only spaces" do
      [ {}, { "MEMBER_EMAIL_FROM" => "" }, { "MEMBER_EMAIL_FROM" => "   " } ].each do |env|
        expect(described_class.from_address(env: env)).to eq("Current Guam <noreply@shimizu-technology.com>")
      end
    end
  end
end
