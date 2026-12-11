require "rails_helper"

# Slice N2: the app shows the words from its own copy; the server records its copy. They must match.
RSpec.describe ConsentWording do
  let(:app_copy) { Rails.root.join("../apps/current/src/lib/consentWording.json") }

  it "matches the Current app's copy word for word" do
    skip "apps/current isn't in this checkout" unless File.exist?(app_copy)

    expect(JSON.parse(File.read(app_copy))).to eq(JSON.parse(File.read(described_class::PATH)))
  end

  it "carries every part of the §6.4 marketing-text disclosure" do
    %w[sms_signup sms_app].each do |key|
      text = described_class.text(described_class::ENTRIES.fetch(key), phone_masked: "•••-•••-0142")
      expect(text).to include("Current Guam (Ambros Inc.)", "recurring automated marketing text messages",
                              "Up to 4 messages a month", "Consent isn’t required to join or to buy anything",
                              "Msg & data rates may apply", "Reply STOP to cancel, HELP for help")
    end
    expect(described_class.text!("sms_app", described_class.version("sms_app"), phone_masked: "•••-•••-0142"))
      .to include("at •••-•••-0142.")
  end

  it "refuses a missing, stale or mismatched version" do
    [ nil, "", "sms-signup-1999", described_class.version("email") ].each do |version|
      expect { described_class.text!("sms_signup", version) }.to raise_error(ConsumerAuthError, /out of date/)
    end
  end
end
