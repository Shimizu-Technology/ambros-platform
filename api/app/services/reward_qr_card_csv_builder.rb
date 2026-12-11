# The print-company file for a Rewards QR batch: one row per card with the link the vendor turns
# into the QR, the typed code printed under it, and the words that go on every card. Built in memory
# by RewardQrPrintJob while the raw tokens exist, like RewardQrCardPdfBuilder, and downloaded once.
#
# Every cell is quoted, and a cell a spreadsheet would read as a formula gets a leading apostrophe
# (the same rule as the Pickups export), so a brand name can never run as a formula.
class RewardQrCardCsvBuilder
  HEADERS = [ "Card number", "QR link", "Typed code", "Points", "Brand", "Last day (Guam)", "Batch" ].freeze
  GUAM_TIMEZONE = "Pacific/Guam".freeze
  FORMULA_START = /\A(?:\s*[=+\-@]|[\t\r\n])/

  def self.build(batch:, brand_name:, cards:)
    last_day = batch.expires_at.in_time_zone(GUAM_TIMEZONE).to_date.iso8601
    rows = cards.map do |card|
      [ card.serial, card.url, card.display_code, batch.points_value, brand_name, last_day, batch.public_reference ]
    end
    ([ HEADERS ] + rows).map { |cells| cells.map { |cell| cell(cell) }.join(",") }.join("\r\n") + "\r\n"
  end

  def self.cell(value)
    text = value.to_s
    text = "'#{text}" if text.match?(FORMULA_START)
    "\"#{text.gsub('"', '""')}\""
  end
  private_class_method :cell
end
