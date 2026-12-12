require "rails_helper"

RSpec.describe ConsumerEmail do
  after { restore_consumer_env! }

  describe ".canonical and .normalize" do
    it "trims, lowercases and NFKC-folds one way, everywhere" do
      expect(described_class.canonical("  Member@Example.TEST \n")).to eq("member@example.test")
      expect(described_class.canonical("ｍｅｍｂｅｒ＠ｅｘａｍｐｌｅ．ｔｅｓｔ")).to eq("member@example.test")
      expect(described_class.canonical("   ")).to be_nil
      expect(described_class.normalize(" Member@Example.TEST ")).to eq("member@example.test")
      expect(described_class.normalize("not an address")).to be_nil
      # No provider-specific folding: these stay different addresses.
      expect(described_class.normalize("first.last+tag@example.test")).to eq("first.last+tag@example.test")
    end
  end

  describe ".digest" do
    it "is the same for any case or spacing of one address" do
      expect(described_class.digest(" MEMBER@example.test")).to eq(described_class.digest("member@example.test"))
    end

    it "is keyed by MARKETING_CONSENT_KEY, never SECRET_KEY_BASE, so rotating SECRET_KEY_BASE keeps it" do
      stub_env("MARKETING_CONSENT_KEY" => "k" * 40)
      before = described_class.digest("member@example.test")
      expected = OpenSSL::HMAC.hexdigest("SHA256", MarketingConsentKey.subkey(:email_sign_in_digest), "member@example.test")
      expect(before).to eq(expected)

      # A rotated SECRET_KEY_BASE (any key the app derives from it) changes nothing.
      allow(Rails.application).to receive(:key_generator).and_return(ActiveSupport::KeyGenerator.new("rotated" * 10))
      allow(Rails.application).to receive(:secret_key_base).and_return("rotated" * 10)
      expect(described_class.digest("member@example.test")).to eq(before)

      stub_env("MARKETING_CONSENT_KEY" => "z" * 40)
      expect(described_class.digest("member@example.test")).not_to eq(before)
    end
  end

  describe "on an account" do
    it "stores the canonical address, with its digest, however it was written" do
      account = create_active_member!(demo_phone(1))
      account.update!(email: "  Member@Example.TEST ")

      expect(account.reload.email).to eq("member@example.test")
      expect(account.email_digest).to eq(described_class.digest("member@example.test"))
    end
  end
end
