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
    expires = @batch.expires_at.in_time_zone(GUAM_TIMEZONE).strftime("%b %-d, %Y")
    lines = [
      [ :bold, 9, "CURRENT GUAM REWARDS" ],
      [ :bold, 18, "+#{@batch.points_value} points" ],
      [ :regular, 11, @brand_name ],
      [ :regular, 9, "Scan with your phone camera, or type this code in the Scan tab:" ],
      [ :bold, 11, card.display_code ],
      [ :regular, 8, "One claim per card. Expires #{expires} (Guam time)." ],
      [ :regular, 8, "21+ only. Rewards are for Guam residents 21 and older. Enjoy responsibly." ],
      [ :regular, 7, "Card #{card.serial} of #{@cards.size} - #{@batch.public_reference}" ]
    ]
    # Each baseline drops by its own line's size plus 4pt. Fits the shortest card (5 per page,
    # 134pt tall): the last baseline sits about 116pt down.
    y = top - 16
    commands << "BT"
    lines.each_with_index do |(font, size, text), index|
      y -= size + 4 unless index.zero?
      commands << "#{font == :bold ? '/F2' : '/F1'} #{size} Tf"
      commands << "1 0 0 1 #{text_x} #{y} Tm"
      commands << "(#{escape_text(text)}) Tj"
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

  def escape_text(text)
    utf8 = text.to_s.dup.force_encoding(Encoding::UTF_8).scrub("?")
    ascii = I18n.transliterate(utf8.tr("‘’“”–—", "''\"\"--"), replacement: "?")
                .encode("ASCII", invalid: :replace, undef: :replace, replace: "?")
                .gsub(/[\r\n\t]+/, " ")
    ascii.gsub("\\") { "\\\\" }.gsub("(") { "\\(" }.gsub(")") { "\\)" }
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
