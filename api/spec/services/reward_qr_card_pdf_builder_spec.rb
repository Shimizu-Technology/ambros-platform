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

  # Each page's drawing, Flate stream inflated.
  def page_streams(pdf)
    pdf.b.scan(/stream\n(.*?)\nendstream/m).flatten.map { |stream| Zlib::Inflate.inflate(stream) }
  end

  # Every text run as [font size, x, text], in drawing order.
  def text_runs(pdf)
    page_streams(pdf).join("\n").scan(%r{/F\d (\d+) Tf\n1 0 0 1 ([\d.]+) [\d.]+ Tm\n\((.*?)\) Tj}).map { |size, x, text| [ size.to_i, x.to_f, text ] }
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
    # The page drawing is compressed, so check what it inflates to.
    expect(page_streams(pdf).join.b).not_to include("\u0000".b, "\e".b, "\u007F".b)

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

  it "puts 5 cards on each page, same size on every page, numbered across the run" do
    pdf = described_class.build(batch: batch, brand_name: "Spec Lager", cards: cards(12))
    expect(pdf).to include("/Count 3")
    streams = page_streams(pdf)
    expect(streams.size).to eq(3)
    expect(streams.map { |s| s.scan(/\(Card \d+ of 12 - QRB-SPEC0001\) Tj/).size }).to eq([ 5, 5, 2 ])
    heights = streams.flat_map { |s| s.scan(/\[4 3\] 0 d [\d.]+ [\d.]+ [\d.]+ ([\d.]+) re S/).flatten }.uniq
    expect(heights.size).to eq(1)
    single = page_streams(described_class.build(batch: batch, brand_name: "Spec Lager", cards: cards(1))).sole
    expect(single.scan(/\[4 3\] 0 d [\d.]+ [\d.]+ [\d.]+ ([\d.]+) re S/).flatten).to eq(heights)
  end

  # Rebuilds each drawn QR from its rectangles (module units) and compares it with the QR the link
  # encodes, so the printed square is exactly the code, quiet zone excluded.
  it "draws each QR exactly as its link encodes it" do
    deck = cards(2)
    streams = page_streams(described_class.build(batch: batch, brand_name: "Spec Lager", cards: deck))
    drawn = streams.sole.scan(/ cm 0 g\n(.*?)\nf Q/m).flatten
    expect(drawn.size).to eq(2)
    deck.zip(drawn).each do |card, rects|
      qr = RQRCodeCore::QRCode.new(card.url, level: :m)
      count = qr.module_count
      grid = Array.new(count) { Array.new(count, false) }
      rects.scan(/(\d+) (\d+) (\d+) 1 re/).each do |x, y, width|
        row = count - 1 - y.to_i
        width.to_i.times { |offset| grid[row][x.to_i + offset] = true }
      end
      expected = Array.new(count) { |row| Array.new(count) { |col| qr.checked?(row, col) } }
      expect(grid).to eq(expected)
    end
  end

  it "marks the proof card as a sample whose QR and typed code can't be claimed" do
    pdf = described_class.build_sample(batch: batch, brand_name: "Spec Lager", short_link_base_url: "https://api.example.test/")
    runs = text_runs(pdf).map(&:last)
    expect(runs).to include(described_class::SAMPLE_DISPLAY_CODE, "+25 points", "Spec Lager")
    expect(runs.last).to start_with("SAMPLE CARD")
    expect(runs.join).not_to include("QRB-SPEC0001")
  end

  it "writes the same PDF page by page to a file as it builds in memory" do
    deck = cards(7)
    file = Tempfile.new([ "spec-qr", ".pdf" ], binmode: true)
    described_class.write(file, batch: batch, brand_name: "Spec Lager", cards: deck)
    file.rewind
    expect(file.read).to eq(described_class.build(batch: batch, brand_name: "Spec Lager", cards: deck))
  ensure
    file&.close!
  end
end
