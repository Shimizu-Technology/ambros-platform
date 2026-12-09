require "rqrcode_core"

# The one-time printable sheet for a Rewards QR batch: one Letter page with 3-5 cut-out cards,
# each carrying its QR (the /s/{code} short link), the typed-code fallback, the points, the brand
# and the expiry. Built in memory by RewardQrBatchCreator while the raw tokens exist, returned to
# the admin once, and never stored.
#
# Plain PDF 1.4 written by hand like CareersApplicationPdfBuilder: Helvetica text plus the QR drawn
# as filled squares, so no font or image files are involved.
class RewardQrCardPdfBuilder
  Card = Data.define(:serial, :url, :display_code)

  PAGE_WIDTH = 612
  PAGE_HEIGHT = 792
  MARGIN = 36
  CARD_GAP = 12
  QR_QUIET_MODULES = 4
  GUAM_TIMEZONE = "Pacific/Guam".freeze
  BRAND_FONT_SIZE = 11
  MIN_FIT_FONT_SIZE = 8
  TEXT_RIGHT_PADDING = 12
  DEFAULT_GLYPH_WIDTH = 556
  # Standard Helvetica AFM advance widths (1/1000 em) for ASCII 32..126.
  HELVETICA_WIDTHS = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584
  ].freeze

  def self.build(batch:, brand_name:, cards:)
    new(batch: batch, brand_name: brand_name, cards: cards).build
  end

  def initialize(batch:, brand_name:, cards:)
    @batch = batch
    @brand_name = brand_name
    @cards = cards
  end

  def build
    assemble(page_stream)
  end

  private

  def card_height
    usable = PAGE_HEIGHT - (2 * MARGIN) - (CARD_GAP * (@cards.size - 1))
    [ usable / @cards.size, 200 ].min
  end

  def page_stream
    height = card_height
    commands = []
    @cards.each_with_index do |card, index|
      top = PAGE_HEIGHT - MARGIN - (index * (height + CARD_GAP))
      commands.concat(card_commands(card, x: MARGIN, top: top, width: PAGE_WIDTH - (2 * MARGIN), height: height))
    end
    commands.join("\n")
  end

  def card_commands(card, x:, top:, width:, height:)
    bottom = top - height
    commands = []
    # Dashed cut line around the card.
    commands << "q 0.6 G 0.75 w [4 3] 0 d #{x} #{bottom} #{width} #{height} re S Q"

    qr_size = height - 24
    qr_x = x + 12
    qr_y = bottom + 12
    commands.concat(qr_commands(card.url, x: qr_x, y: qr_y, size: qr_size))

    text_x = qr_x + qr_size + 18
    text_width = x + width - TEXT_RIGHT_PADDING - text_x
    expires = @batch.expires_at.in_time_zone(GUAM_TIMEZONE).strftime("%b %-d, %Y")
    brand_size, brand_text = self.class.fit_text(@brand_name, BRAND_FONT_SIZE, text_width)
    lines = [
      [ :bold, 9, "CURRENT GUAM REWARDS" ],
      [ :bold, 18, "+#{@batch.points_value} points" ],
      [ :regular, BRAND_FONT_SIZE, brand_text, brand_size ],
      [ :regular, 9, "Scan with your phone camera, or type this code in the Scan tab:" ],
      [ :bold, 11, card.display_code ],
      [ :regular, 8, "One claim per card. Expires #{expires} (Guam time)." ],
      [ :regular, 8, "21+ only. Rewards are for Guam residents 21 and older. Enjoy responsibly." ],
      [ :regular, 7, "Card #{card.serial} of #{@cards.size} - #{@batch.public_reference}" ]
    ]
    # Each baseline drops by its line's nominal size plus 4pt (a shrunk brand name keeps its slot,
    # so the code and expiry never move). Fits the shortest card (5 per page, 134pt tall): the last
    # baseline sits about 116pt down.
    y = top - 16
    commands << "BT"
    lines.each_with_index do |(font, size, text, render_size), index|
      y -= size + 4 unless index.zero?
      commands << "#{font == :bold ? '/F2' : '/F1'} #{render_size || size} Tf"
      commands << "1 0 0 1 #{text_x} #{y} Tm"
      commands << "(#{escape_pdf(self.class.pdf_ascii(text))}) Tj"
    end
    commands << "ET"
    commands
  end

  # Error correction M survives a crease or a smudge on a printed card.
  def qr_commands(url, x:, y:, size:)
    qr = RQRCodeCore::QRCode.new(url, level: :m)
    count = qr.module_count
    module_size = size.to_f / (count + (2 * QR_QUIET_MODULES))
    origin_x = x + (QR_QUIET_MODULES * module_size)
    origin_top = y + size - (QR_QUIET_MODULES * module_size)

    rects = []
    count.times do |row|
      count.times do |col|
        next unless qr.checked?(row, col)

        rx = origin_x + (col * module_size)
        ry = origin_top - ((row + 1) * module_size)
        rects << format("%.3f %.3f %.3f %.3f re", rx, ry, module_size, module_size)
      end
    end
    [ "q 0 g", *rects, "f Q" ]
  end

  def escape_pdf(ascii)
    ascii.gsub("\\") { "\\\\" }.gsub("(") { "\\(" }.gsub(")") { "\\)" }
  end

  class << self
    # What Helvetica (WinAnsi, ASCII subset) will actually draw for this text.
    def pdf_ascii(text)
      utf8 = text.to_s.dup.force_encoding(Encoding::UTF_8).scrub("?")
      I18n.transliterate(utf8.tr("‘’“”–—", "''\"\"--"), replacement: "?")
          .encode("ASCII", invalid: :replace, undef: :replace, replace: "?")
          .gsub(/[[:cntrl:]]+/, " ") # tabs, line breaks, NUL, ESC, DEL: never raw bytes in the PDF
    end

    # Width in points of regular Helvetica text at `size`, from the standard Helvetica AFM.
    # Anything outside printable ASCII (which pdf_ascii already removes) counts as a digit's width
    # rather than indexing the table from the end.
    def text_width(text, size)
      pdf_ascii(text).each_char.sum do |char|
        index = char.ord - 32
        index.between?(0, HELVETICA_WIDTHS.length - 1) ? HELVETICA_WIDTHS[index] : DEFAULT_GLYPH_WIDTH
      end * size / 1000.0
    end

    # [font size, text] that fits max_width: the nominal size if it fits, else down to
    # MIN_FIT_FONT_SIZE, else truncated at that size with "...".
    def fit_text(text, size, max_width)
      size.downto(MIN_FIT_FONT_SIZE) do |candidate|
        return [ candidate, text ] if text_width(text, candidate) <= max_width
      end

      ascii = pdf_ascii(text)
      ascii = ascii[0...-1] while ascii.length.positive? && text_width("#{ascii.rstrip}...", MIN_FIT_FONT_SIZE) > max_width
      [ MIN_FIT_FONT_SIZE, "#{ascii.rstrip}..." ]
    end
  end

  def assemble(stream)
    objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [ 5 0 R ] /Count 1 >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 #{PAGE_WIDTH} #{PAGE_HEIGHT} ] " \
      "/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>",
      "<< /Length #{stream.bytesize} >>\nstream\n#{stream}\nendstream"
    ]

    output = +"%PDF-1.4\n"
    offsets = []
    objects.each_with_index do |body, index|
      offsets << output.bytesize
      output << "#{index + 1} 0 obj\n#{body}\nendobj\n"
    end

    xref_offset = output.bytesize
    output << "xref\n0 #{objects.length + 1}\n0000000000 65535 f \n"
    offsets.each { |offset| output << format("%010d 00000 n \n", offset) }
    output << "trailer\n<< /Size #{objects.length + 1} /Root 1 0 R >>\nstartxref\n#{xref_offset}\n%%EOF\n"
    output.b
  end
end
