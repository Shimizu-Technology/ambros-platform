require "rails_helper"

RSpec.describe "Consumer auth units" do
  describe ConsumerTokens do
    it "refuses non-string and empty access tokens without decoding" do
      [ nil, "", 12_345, [ "token" ], { "t" => 1 } ].each do |token|
        expect { described_class.authenticate!(token) }
          .to raise_error(ConsumerAuthError) { |error| expect(error.code).to eq("invalid_consumer_token") }
      end
    end
  end

  describe ResendEmailClient do
    let(:envelope) do
      { from: "noreply@shimizu-technology.com", to: [ "admin@shimizu-technology.com" ], subject: "s", text: "t" }
    end

    [ Net::HTTPBadResponse, EOFError, Errno::ECONNRESET, Net::ReadTimeout ].each do |error_class|
      it "returns network_error instead of raising on #{error_class}" do
        http = instance_double(Net::HTTP)
        allow(Net::HTTP).to receive(:new).and_return(http)
        allow(http).to receive(:use_ssl=)
        allow(http).to receive(:open_timeout=)
        allow(http).to receive(:read_timeout=)
        allow(http).to receive(:request).and_raise(error_class)

        response = described_class.post(envelope: envelope, api_key: "re_synthetic_test_key")

        expect(response.delivered).to be(false)
        expect(response.status).to eq("network_error")
      end
    end
  end

  describe ConsumerAuthLock do
    it "derives a stable signed 64-bit key per namespace and value" do
      key = described_class.advisory_key("phone", demo_phone(1))

      expect(key).to be_between(-(2**63), (2**63) - 1)
      expect(described_class.advisory_key("phone", demo_phone(1))).to eq(key)
      expect(described_class.advisory_key("phone", demo_phone(2))).not_to eq(key)
      expect(described_class.advisory_key("account", 1)).not_to eq(described_class.advisory_key("phone", 1))
    end
  end
end
