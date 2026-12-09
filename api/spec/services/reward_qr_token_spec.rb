require "rails_helper"

RSpec.describe RewardQrToken do
  it "generates 28 Crockford base32 characters (140 bits) from SecureRandom, all distinct in practice" do
    tokens = Array.new(500) { described_class.generate }
    expect(tokens).to all(match(described_class::FORMAT))
    expect(tokens.uniq.size).to eq(500)
    expect(described_class::LENGTH * Math.log2(described_class::ALPHABET.length)).to be >= 128
  end

  it "normalizes the typed form and rejects anything else" do
    token = described_class.generate
    expect(described_class.normalize(token)).to eq(token)
    expect(described_class.normalize(described_class.display(token).downcase)).to eq(token)
    expect(described_class.normalize("  #{token.tr('0', 'O').tr('1', 'I')}  ")).to eq(token)
    expect(described_class.normalize("#{token[0, 14]}\r\n#{token[14..]}\n")).to eq(token)
    expect(described_class.normalize("\t#{described_class.display(token)}\r")).to eq(token)
    expect(described_class.display(token)).to match(/\A(?:[0-9A-Z]{4}-){6}[0-9A-Z]{4}\z/)

    [ nil, 123, "", token[0..-2], "#{token}A", "U" * 28, "x" * 65 ].each do |bad|
      expect(described_class.normalize(bad)).to be_nil, "expected #{bad.inspect} to be refused"
    end
  end

  describe ".key" do
    it "uses REWARD_QR_HMAC_KEY when set and the development fallback otherwise outside enforced mode" do
      expect(described_class.key(env: { "REWARD_QR_HMAC_KEY" => " k#{'x' * 40} " })).to eq("k#{'x' * 40}")
      expect(described_class.key(env: {})).to eq(described_class::DEV_TEST_KEY)
    end

    it "fails closed when PlatformMode is enforced and no key is set" do
      expect { described_class.key(env: { "PLATFORM_MODE_ENFORCE" => "true" }) }
        .to raise_error(described_class::ConfigurationError, /REWARD_QR_HMAC_KEY/)
    end
  end
end
