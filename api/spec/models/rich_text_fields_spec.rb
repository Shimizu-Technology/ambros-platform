require "rails_helper"

# The raw-HTML rule runs the same cases as packages/rich-text/src/rawHtml.ts (Vitest), from one
# shared JSON file, so the API and the admin can't drift apart.
RSpec.describe RichTextFields do
  cases = JSON.parse(Rails.root.join("../packages/rich-text/src/raw-html-cases.json").read)

  cases.fetch("rejected").each do |value|
    it "refuses #{value.inspect}" do
      expect(described_class.raw_html?(value)).to be(true)
    end
  end

  cases.fetch("accepted").each do |value|
    it "accepts #{value.inspect}" do
      expect(described_class.raw_html?(value)).to be(false)
    end
  end

  it "stays fast on long runs of unclosed tags" do
    [
      "<a " * 10_000,
      "#{'<a ' * 10_000}>",
      ">#{'<a ' * 10_000}",
      "#{'<a' * 10_000}>",
      "#{'< a ' * 10_000}>"
    ].each do |value|
      started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
      described_class.raw_html?(value)
      expect(Process.clock_gettime(Process::CLOCK_MONOTONIC) - started).to be < 0.25
    end
  end
end
