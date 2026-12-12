# CSV for staff downloads that open in Excel: a byte-order mark so the accents read right, every
# cell quoted, and a cell a spreadsheet would read as a formula (=, +, -, @ first, also after
# leading spaces or line breaks, or a tab, return or line break first) gets a leading apostrophe,
# so a title or a code can never run as a formula.
module SpreadsheetCsv
  BOM = "﻿".freeze
  FORMULA_START = /\A(?:\s*[=+\-@]|[\t\r\n])/

  module_function

  def line(cells)
    cells.map { |cell| cell(cell) }.join(",") + "\r\n"
  end

  def cell(value)
    text = value.to_s
    text = "'#{text}" if text.match?(FORMULA_START)
    "\"#{text.gsub('"', '""')}\""
  end
end
