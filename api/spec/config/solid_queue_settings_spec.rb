require "rails_helper"

RSpec.describe SolidQueueSettings do
  describe ".shutdown_timeout_seconds" do
    def timeout_for(value)
      described_class.shutdown_timeout_seconds({ "SOLID_QUEUE_SHUTDOWN_TIMEOUT" => value })
    end

    it "defaults to 20 seconds: above the 8s rebuild-hook HTTP budget, below Render's 30s SIGTERM window" do
      expect(described_class.shutdown_timeout_seconds({})).to eq(20)
      expect(timeout_for(nil)).to eq(20)
      expect(timeout_for("")).to eq(20)
      expect(timeout_for("  ")).to eq(20)
    end

    it "accepts a positive whole number of seconds" do
      expect(timeout_for("25")).to eq(25)
      expect(timeout_for(" 12 ")).to eq(12)
    end

    it "falls back to the default for zero, negative or non-integer values" do
      %w[0 -5 abc 1.5 20s 0x10].each do |value|
        expect { expect(timeout_for(value)).to eq(20) }.to output(/Ignoring SOLID_QUEUE_SHUTDOWN_TIMEOUT/).to_stderr
      end
    end

    it "is what the app hands Solid Queue at boot" do
      expect(SolidQueue.shutdown_timeout).to eq(described_class.shutdown_timeout_seconds.seconds)
    end
  end
end
