require "rails_helper"

RSpec.describe RewardQrCardPdfBuilder do
  let(:batch) do
    RewardQrBatch.new(public_reference: "QRB-SPEC0001", points_value: 25, expires_at: Time.utc(2027, 3, 1, 13, 59, 59))
  end

  def cards(count)
    Array.new(count) do |i|
      described_class::Card.new(serial: i + 1, url: "https://api.example.test/s/#{RewardQrToken.generate}",
                                display_code: RewardQrToken.display(RewardQrToken.generate))
    end
  end

  # Every text run as [font size, x, text], in drawing order.
  def text_runs(pdf)
    pdf.scan(%r{/F\d (\d+) Tf\n1 0 0 1 ([\d.]+) [\d.]+ Tm\n\((.*?)\) Tj}).map { |size, x, text| [ size.to_i, x.to_f, text ] }
  end

  # Right edge of the text column: page width - margin - padding.
  let(:right_edge) { described_class::PAGE_WIDTH - described_class::MARGIN - described_class::TEXT_RIGHT_PADDING }

  it "keeps a short brand name at 11pt" do
    runs = text_runs(described_class.build(batch: batch, brand_name: "Spec Lager", cards: cards(5)))
    brand = runs.find { |(_, _, text)| text == "Spec Lager" }
    expect(brand.first).to eq(11)
  end

  it "fits a very long brand name inside the card on a 5-card sheet, keeping the code and expiry lines" do
    long_name = "Synthetic #{'W' * 100}"
    pdf = described_class.build(batch: batch, brand_name: long_name, cards: cards(5))
    runs = text_runs(pdf)

    brand_runs = runs.select { |(_, _, text)| text.start_with?("Synthetic W") }
    expect(brand_runs.size).to eq(5)
    brand_runs.each do |(size, x, text)|
      expect(size).to eq(described_class::MIN_FIT_FONT_SIZE)
      expect(text).to end_with("...")
      expect(x + described_class.text_width(text, size)).to be <= right_edge
    end
    expect(runs.count { |(_, _, text)| text.start_with?("One claim per card. Expires Mar 1, 2027") }).to eq(5)
    expect(runs.count { |(_, _, text)| text.match?(/\A(?:[0-9A-Z]{4}-){6}[0-9A-Z]{4}\z/) }).to eq(5)
  end

  it "shrinks a slightly long name before truncating it" do
    name = "Synthetic Island Brewing Company Reserve Lager"
    max_width = described_class.text_width(name, 11) - 20
    size, text = described_class.fit_text(name, 11, max_width)
    expect(text).to eq(name)
    expect(size).to be < 11
    expect(size).to be >= described_class::MIN_FIT_FONT_SIZE
    expect(described_class.text_width(text, size)).to be <= max_width
  end

  it "never writes control characters and never indexes the width table from the end" do
    nasty = "Spec\u0000Lager\u0007\e[31m\u007F\r\nNight"
    expect(described_class.pdf_ascii(nasty)).not_to match(/[[:cntrl:]]/)
    pdf = described_class.build(batch: batch, brand_name: nasty, cards: cards(3))
    brand = text_runs(pdf).find { |(_, _, text)| text.start_with?("Spec") }
    expect(brand.last).not_to match(/[[:cntrl:]]/)
    expect(pdf.b).not_to include("\u0000".b, "\e".b, "\u007F".b)

    # A control character that reached text_width would index HELVETICA_WIDTHS negatively
    # (ord - 32 < 0) and silently read the last entry; it counts as a default glyph instead.
    allow(described_class).to receive(:pdf_ascii) { |text| text }
    expect(described_class.text_width("\u0000", 1000)).to eq(described_class::DEFAULT_GLYPH_WIDTH)
  end

  it "measures with the Helvetica AFM widths" do
    expect(described_class.text_width("W", 10)).to eq(9.44)
    expect(described_class.text_width("i", 10)).to eq(2.22)
    expect(described_class.text_width("Fōkai", 10)).to eq(described_class.text_width("Fokai", 10))
  end
end
