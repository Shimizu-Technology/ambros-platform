require "rails_helper"

RSpec.describe ConsumerAgePolicy do
  let(:guam) { Time.find_zone!("Pacific/Guam") }

  def evaluate(raw, at)
    described_class.evaluate(raw, now: at).code
  end

  it "passes on the 21st birthday and refuses the day before (Guam date)" do
    at = guam.local(2026, 12, 10, 0, 0)
    expect(evaluate("2005-12-10", at)).to eq(:ok)
    expect(evaluate("2005-12-11", at)).to eq(:under_21)
    expect(evaluate("2005-12-09", at)).to eq(:ok)
  end

  it "moves a Feb 29 birthday to Mar 1 in non-leap years and keeps Feb 29 in leap years" do
    expect(described_class.twenty_first_birthday(Date.new(2004, 2, 29))).to eq(Date.new(2025, 3, 1))
    expect(described_class.twenty_first_birthday(Date.new(2003, 2, 28))).to eq(Date.new(2024, 2, 28))
    expect(described_class.twenty_first_birthday(Date.new(2007, 2, 28))).to eq(Date.new(2028, 2, 28))
    # 21 years after a leap year is never a leap year, so Feb 29 always becomes Mar 1.
    expect(evaluate("2004-02-29", guam.local(2025, 2, 28, 23, 59))).to eq(:under_21)
    expect(evaluate("2004-02-29", guam.local(2025, 3, 1, 0, 0))).to eq(:ok)
  end

  it "uses the Guam calendar date across the UTC date line" do
    expect(evaluate("2005-12-10", Time.utc(2026, 12, 9, 14, 0))).to eq(:ok)     # Guam 12-10 00:00
    expect(evaluate("2005-12-10", Time.utc(2026, 12, 9, 13, 59))).to eq(:under_21) # Guam 12-09 23:59
  end

  it "treats malformed, impossible, future and pre-1900 dates as invalid" do
    at = guam.local(2026, 12, 10, 9, 0)
    [ "2005-02-30", "2005-13-01", "05-12-10", "12/10/2005", "2026-12-11", "1899-12-31", "", nil, 20_051_210, "2005-1-1" ]
      .each { |raw| expect(evaluate(raw, at)).to eq(:invalid_birth_date), "expected #{raw.inspect} to be invalid" }
  end

  it "returns only a verdict, never the date it was given" do
    result = described_class.evaluate("1990-06-15", now: guam.local(2026, 12, 10, 9, 0))

    expect(result.to_h).to eq(code: :ok)
    expect(result.inspect).not_to include("1990")
  end
end
