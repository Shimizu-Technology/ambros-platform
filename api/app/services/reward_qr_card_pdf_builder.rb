require "rqrcode_core"
require "zlib"

# The printable card file for a Rewards QR batch: Letter pages of 5 cut-out cards each (every card
# the same size, so the proof card matches the run), each card carrying its QR (the
# /s/{code} short link), the typed-code fallback, the points, the brand and the expiry. Built in
# memory by RewardQrPrintJob while the raw tokens exist; the job keeps it in the private bucket
# until its one download.
#
# Plain PDF 1.4 written by hand like CareersApplicationPdfBuilder: Helvetica text plus the QR drawn
# as filled squares, so no font or image files are involved. Each page's drawing is Flate-compressed
# and each QR is drawn in module units (one rectangle per run of dark modules in a row), so a
# 5,000-card run stays a few megabytes.
#
# sample: true prints the proof card staff check before a run: the same layout, but the QR and the
# typed code say SAMPLE and can't be claimed (they aren't a 28-character code).
class RewardQrCardPdfBuilder
  Card = Data.define(:serial, :url, :display_code)

  CARDS_PER_PAGE = 5
  SAMPLE_DISPLAY_CODE = "SAMPLE - NOT A REAL CODE".freeze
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

  def self.build(batch:, brand_name:, cards:, sample: false)
    new(batch: batch, brand_name: brand_name, cards: cards, sample: sample).build
  end

  # Writes the PDF to `io` (RewardQrPrintJob passes a Tempfile) and returns it.
  def self.write(io, batch:, brand_name:, cards:)
    new(batch: batch, brand_name: brand_name, cards: cards).write_pdf(io)
  end

  # The proof card for a batch that hasn't been made yet (an unsaved RewardQrBatch).
  def self.build_sample(batch:, brand_name:, short_link_base_url:)
    card = Card.new(serial: 1, url: "#{short_link_base_url.to_s.chomp('/')}/s/SAMPLE", display_code: SAMPLE_DISPLAY_CODE)
    build(batch: batch, brand_name: brand_name, cards: [ card ], sample: true)
  end

  def initialize(batch:, brand_name:, cards:, sample: false)
    @batch = batch
    @brand_name = brand_name
    @cards = cards
    @sample = sample
  end

  def build
    write_pdf(StringIO.new(+"".b)).string
  end

  # Objects 1-4 are the catalog, the page tree and the two fonts; each page is then a page object
  # followed by its compressed content stream. Pages are built and written one at a time, so only
  # one page's drawing and the byte offsets are ever held in memory.
  def write_pdf(io)
    page_count = @cards.each_slice(CARDS_PER_PAGE).size
    page_ids = Array.new(page_count) { |index| 5 + (2 * index) }
    offsets = []
    position = 0
    emit = lambda do |bytes|
      io.write(bytes)
      position += bytes.bytesize
    end
    object = lambda do |body|
      offsets << position
      emit.call("#{offsets.size} 0 obj\n".b)
      emit.call(body.b)
      emit.call("\nendobj\n".b)
    end

    emit.call("%PDF-1.4\n".b)
    object.call("<< /Type /Catalog /Pages 2 0 R >>")
    object.call("<< /Type /Pages /Kids [ #{page_ids.map { |id| "#{id} 0 R" }.join(' ')} ] /Count #{page_count} >>")
    object.call("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    object.call("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
    @cards.each_slice(CARDS_PER_PAGE).with_index do |page_cards, index|
      stream = Zlib::Deflate.deflate(page_stream(page_cards))
      object.call("<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 #{PAGE_WIDTH} #{PAGE_HEIGHT} ] " \
                  "/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents #{page_ids[index] + 1} 0 R >>")
      object.call("<< /Length #{stream.bytesize} /Filter /FlateDecode >>\nstream\n".b + stream + "\nendstream".b)
    end

    xref_offset = position
    emit.call("xref\n0 #{offsets.size + 1}\n0000000000 65535 f \n".b)
    offsets.each { |offset| emit.call(format("%010d 00000 n \n", offset).b) }
    emit.call("trailer\n<< /Size #{offsets.size + 1} /Root 1 0 R >>\nstartxref\n#{xref_offset}\n%%EOF\n".b)
    io
  end

  private

  # A full page's card height, for every batch size and the proof card.
  def card_height
    (PAGE_HEIGHT - (2 * MARGIN) - (CARD_GAP * (CARDS_PER_PAGE - 1))) / CARDS_PER_PAGE
  end

  def page_stream(page_cards)
    height = card_height
    commands = []
    page_cards.each_with_index do |card, index|
      top = PAGE_HEIGHT - MARGIN - (index * (height + CARD_GAP))
      commands.concat(card_commands(card, x: MARGIN, top: top, width: PAGE_WIDTH - (2 * MARGIN), height: height))
    end
    commands.join("\n")
  end

  def footer(card)
    return "SAMPLE CARD - for checking the print only. It can't be claimed." if @sample

    "Card #{card.serial} of #{@cards.size} - #{@batch.public_reference}"
  end

  def card_commands(card, x:, top:, width:, height:)
    bottom = top - height
    commands = []
    # Dashed cut line around the card.
    commands << "q 0.6 G 0.75 w [4 3] 0 d #{x} #{bottom} #{width} #{height} re S Q"

    qr_size = height - 24
    qr_x = x + 12
    qr_y = bottom + 12
    commands.concat(self.class.qr_commands(card.url, x: qr_x, y: qr_y, size: qr_size))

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
      [ :regular, 7, footer(card) ]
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

  def escape_pdf(ascii)
    ascii.gsub("\\") { "\\\\" }.gsub("(") { "\\(" }.gsub(")") { "\\)" }
  end

  class << self
    # Error correction M survives a crease or a smudge on a printed card. Drawn in module units (the
    # cm scales one unit to one module, origin at the QR's bottom-left module), one rectangle per run
    # of dark modules in a row.
    def qr_commands(url, x:, y:, size:)
      qr = RQRCodeCore::QRCode.new(url, level: :m)
      count = qr.module_count
      module_size = size.to_f / (count + (2 * QR_QUIET_MODULES))
      origin_x = x + (QR_QUIET_MODULES * module_size)
      origin_y = y + (QR_QUIET_MODULES * module_size)

      rects = []
      count.times do |row|
        col = 0
        while col < count
          unless qr.checked?(row, col)
            col += 1
            next
          end

          start = col
          col += 1 while col < count && qr.checked?(row, col)
          rects << "#{start} #{count - row - 1} #{col - start} 1 re"
        end
      end
      [ format("q %.4f 0 0 %.4f %.3f %.3f cm 0 g", module_size, module_size, origin_x, origin_y), *rects, "f Q" ]
    end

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
end
