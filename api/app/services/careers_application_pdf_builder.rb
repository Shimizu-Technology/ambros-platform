# The printable employment application for one job (slice C4): Letter pages with the Ambros
# wordmark and colours, fill-in boxes for the applicant's details, each of the job's questions with
# the right kind of answer space (boxes and lines, a box per choice, Yes and No boxes, month and
# year), grouped under its section, then the equal opportunity statement with the way to ask for an
# accommodation (LC-18), then the applicant privacy notice with its version, the
# consent box, a signature and date line, and a small "For HR" box for the reference HR gives it
# when they add it to the inbox (slice C5). The first page carries a QR that opens the online form.
# Every page is numbered.
#
# Plain PDF 1.4 written by hand like RewardQrCardPdfBuilder (whose QR drawing and Helvetica widths
# this reuses): Helvetica text, lines and filled shapes, so no font or image files are involved.
# Layout works in blocks: each block knows its height and draws itself at a top edge, and a block
# that doesn't fit starts the next page (a section heading moves with its first question).
class CareersApplicationPdfBuilder
  PAGE_WIDTH = 612
  PAGE_HEIGHT = 792
  MARGIN_X = 48
  CONTENT_WIDTH = PAGE_WIDTH - (2 * MARGIN_X)
  FIRST_PAGE_TOP = 626
  NEXT_PAGE_TOP = 734
  CONTENT_BOTTOM = 58
  # The room on a page after the first, for a block and whatever must stay with it.
  PAGE_CAPACITY = NEXT_PAGE_TOP - CONTENT_BOTTOM
  QR_SIZE = 88
  BOX_HEIGHT = 22
  CHECKBOX = 10
  # Bold Helvetica runs about a tenth wider than regular; wrapping uses that margin.
  BOLD_WIDTH_FACTOR = 1.1

  # Heritage Mosaic colours (AGENTS.md), as PDF RGB fractions.
  CRIMSON = "0.890 0.149 0.153".freeze # #E32627
  CRIMSON_DARK = "0.718 0.114 0.125".freeze # #B71D20
  INK = "0.110 0.098 0.086".freeze # #1C1916
  INK_SOFT = "0.290 0.263 0.235".freeze # #4A433C
  KRAFT = "0.663 0.529 0.353".freeze # #A9875A
  PAPER = "0.922 0.890 0.839".freeze # #EBE3D6

  FALLBACK_NOTICE = "Information on this application is seen only by Ambros Inc. Human Resources staff and is kept " \
                    "for 12 months after the date you apply, our hiring decision or the job posting closing, whichever is latest.".freeze
  DEV_SITE_URL = "http://localhost:5173".freeze

  # Curly quotes, dashes and the middle dot (in branch names) as their plain ASCII stand-ins.
  TYPOGRAPHY = { "‘" => "'", "’" => "'", "“" => "\"", "”" => "\"", "–" => "-", "—" => "-", "·" => "-" }.freeze

  Block = Data.define(:height, :draw, :keep_with_next)

  # notice_version: the applicant notice version the printout carries (SiteSetting's, by default).
  # apply_url: where the QR points; nil leaves the QR off (no site address configured).
  # eeo: [statement, accommodation contact line]; SiteSetting's, by default.
  def self.build(job_posting:, privacy_notice:, notice_version: nil, apply_url: :default, eeo: :default)
    url = apply_url == :default ? apply_url_for(job_posting) : apply_url
    if eeo == :default
      setting = SiteSetting.current
      eeo = [ setting.eeo_statement, setting.accommodation_contact_line ]
    end
    new(job_posting: job_posting, privacy_notice: privacy_notice, notice_version: notice_version, apply_url: url,
        eeo: eeo).build
  end

  # The public apply page, on the Ambros site (AMBROS_SITE_URL; localhost in development). nil in
  # preview or production when it isn't set, so a printout never points somewhere wrong.
  def self.apply_url_for(job_posting, env: ENV)
    base = MemberEmail.configured_url(env["AMBROS_SITE_URL"], env) ||
           (PlatformMode.enforced?(env: env) ? nil : DEV_SITE_URL)
    base && "#{base}/careers/#{job_posting.slug}/apply"
  end

  def initialize(job_posting:, privacy_notice:, notice_version:, apply_url:, eeo: [ nil, nil ])
    @job_posting = job_posting
    @eeo_statement = eeo[0].to_s.strip.presence || LegalPageDefaults::EEO_STATEMENT
    @accommodation_contact = eeo[1].to_s.strip.presence
    @privacy_notice = privacy_notice.to_s.strip
    @notice_version = notice_version.presence || SiteSetting.current.applicant_notice_version
    @apply_url = apply_url
  end

  def build
    pages = paginate(compose_blocks)
    assemble_pdf(pages.each_with_index.map { |commands, index| page_commands(commands, index, pages.size) })
  end

  private

  # ---- Content -----------------------------------------------------------------------------

  def drop_off_instructions
    branch = @job_posting.branch
    return "Drop off at the #{branch.name} office" unless branch.active?

    hq = branch.slug == SiteSetting::HEADQUARTERS_BRANCH_SLUG
    address = hq ? SiteSetting.public_headquarters&.dig(:address) : branch.address
    if address.present?
      office = hq ? "Guam HQ reception" : branch.name
      "Drop off at #{office}, #{address.lines.map(&:strip).compact_blank.join(', ')}"
    else
      [ "Drop off at the #{branch.name} office", branch.phone ].compact_blank.join(", ")
    end
  end

  def compose_blocks
    blocks = []
    wrap(drop_off_instructions, 10, CONTENT_WIDTH, bold: true).each { |line| blocks << text_line(line, size: 10, leading: 14, bold: true) }
    blocks << spacer(8)
    blocks << section_heading("About you", note: "* Required")
    blocks << box_row([ [ "Full name *", 1.0 ] ])
    blocks << box_row([ [ "Email *", 0.6 ], [ "Phone *", 0.4 ] ])
    blocks << box_row([ [ "Mailing address", 1.0 ] ])

    fields = Array(@job_posting.effective_fields).map { |field| field.to_h.transform_keys(&:to_s) }
    if fields.any?
      current_section = nil
      required = fields.any? { |field| field["required"] == true }
      blocks << section_heading("Questions for this job", note: required ? "* Required" : nil)
      fields.each_with_index do |field, index|
        section = field["section"].to_s.strip.presence
        if section && section != current_section
          blocks << subsection_heading(section)
          current_section = section
        end
        blocks.concat(question_blocks(field, index + 1))
      end
    end

    blocks << section_heading("Equal opportunity employer")
    wrap(@eeo_statement.gsub(/\s+/, " "), 8.5, CONTENT_WIDTH).each { |line| blocks << text_line(line, size: 8.5, leading: 11) }
    if @accommodation_contact
      blocks << spacer(4)
      wrap("To ask for an accommodation: #{@accommodation_contact}", 8.5, CONTENT_WIDTH, bold: true)
        .each { |line| blocks << text_line(line, size: 8.5, leading: 11, bold: true) }
    end

    blocks << section_heading("Privacy notice and your signature")
    notice_paragraphs.each do |paragraph|
      wrap(paragraph, 8.5, CONTENT_WIDTH).each { |line| blocks << text_line(line, size: 8.5, leading: 11) }
      blocks << spacer(4)
    end
    blocks << text_line("Applicant notice version #{@notice_version}", size: 8, leading: 14, color: INK_SOFT, bold: true)
    if @apply_url
      policy = "Privacy Policy: #{URI.join(@apply_url, '/privacy')}"
      wrap(policy, 9.5, CONTENT_WIDTH, bold: true).each { |line| blocks << text_line(line, size: 9.5, leading: 15, bold: true) }
    end
    documents = @apply_url ? "the applicant notice and the Privacy Policy" : "the applicant notice"
    blocks << checkbox_statement("* I've read #{documents}, and the information I'm giving is true and complete.")
    blocks << signature_block
    blocks << hr_box
    blocks
  end

  # The notice is stored as light Markdown (the legal pages editor): keep its words, drop the marks.
  def notice_paragraphs
    text = @privacy_notice.presence || FALLBACK_NOTICE
    text.split(/\n\s*\n/).map do |paragraph|
      paragraph.gsub(/\[([^\]]+)\]\([^)]*\)/, '\1')
               .gsub(/^\s*#+\s*/, "")
               .gsub(/^\s*[-*]\s+/, "- ")
               .gsub(/(\*\*|__|`)/, "")
               .gsub(/\s+/, " ")
               .strip
    end.reject(&:empty?)
  end

  # A question is one block, except a pick-from-a-list one: its label and help, then a block per
  # row of choices, so a long list runs on over a page instead of stranding its heading.
  def question_blocks(field, number)
    label = "#{number}. #{field['label']}#{field['required'] == true ? ' *' : ''}"
    label_lines = wrap(label, 10, CONTENT_WIDTH, bold: true)
    help_lines = field["help_text"].present? ? wrap(field["help_text"], 8.5, CONTENT_WIDTH - 12) : []
    head_height = (label_lines.size * 13) + (help_lines.size * 11) + 4
    draw_head = lambda do |top|
      y = top
      out = []
      label_lines.each do |line|
        y -= 13
        out << text(MARGIN_X, y + 3, line, size: 10, bold: true)
      end
      help_lines.each do |line|
        y -= 11
        out << text(MARGIN_X + 12, y + 2, line, size: 8.5, color: INK_SOFT)
      end
      out
    end

    if field["field_type"].to_s == "select"
      rows = option_rows(Array(field["options"]).map(&:to_s), CONTENT_WIDTH - 12)
      head = Block.new(height: head_height, draw: draw_head, keep_with_next: rows.any?)
      return [ head ] if rows.empty?

      return [ head, *rows.each_with_index.map { |row, index| option_row_block(row, last: index == rows.size - 1) } ]
    end

    answer_height, answer = answer_space(field)
    draw = ->(top) { draw_head.call(top) + answer.call(top - head_height) }
    [ Block.new(height: head_height + answer_height + 12, draw: draw, keep_with_next: false) ]
  end

  # One row of choices: each a box and its words, the words wrapped when they are long.
  def option_row_block(row, last:)
    x = MARGIN_X + 12
    lines = row.map { |item| item[:lines].size }.max
    row_height = (lines * 12) + 4
    draw = lambda do |top|
      row.flat_map do |item|
        item_x = x + item[:offset]
        [
          box(item_x, top - CHECKBOX - 1, CHECKBOX, CHECKBOX),
          *item[:lines].each_with_index.map { |line, index| text(item_x + CHECKBOX + 6, top - 9.5 - (index * 12), line, size: 9.5) }
        ]
      end
    end
    Block.new(height: row_height + (last ? 12 : 0), draw: draw, keep_with_next: false)
  end

  # [height, ->(top) { commands }] for the kind of answer the question wants.
  def answer_space(field)
    x = MARGIN_X + 12
    width = CONTENT_WIDTH - 12
    case field["field_type"].to_s
    when "yes_no"
      [ 14, ->(top) { checkbox_with_label(x, top, "Yes") + checkbox_with_label(x + 70, top, "No") } ]
    when "checkbox"
      [ 14, ->(top) { checkbox_with_label(x, top, "Yes") } ]
    when "textarea"
      [ 66, ->(top) { [ box(x, top - 66, width, 66), *[ 22, 44 ].map { |down| rule(x + 6, top - down, width - 12) } ] } ]
    when "date_month_year"
      [ BOX_HEIGHT, lambda do |top|
        [
          box(x, top - BOX_HEIGHT, 44, BOX_HEIGHT),
          text(x + 50, top - 15, "/", size: 12),
          box(x + 60, top - BOX_HEIGHT, 64, BOX_HEIGHT),
          text(x + 132, top - 15, "Month / Year (MM / YYYY)", size: 8, color: INK_SOFT)
        ]
      end ]
    when "number"
      [ BOX_HEIGHT, ->(top) { [ box(x, top - BOX_HEIGHT, 140, BOX_HEIGHT) ] } ]
    else
      [ BOX_HEIGHT, ->(top) { [ box(x, top - BOX_HEIGHT, width, BOX_HEIGHT) ] } ]
    end
  end

  # Choices flow left to right, a box and its words each, onto as many rows as they need. A choice
  # too long to share a row gets one to itself and wraps, never cut short: two long choices that
  # differ only at the end still print differently.
  def option_rows(options, width)
    text_room = width - CHECKBOX - 6
    rows = [ [] ]
    cursor = 0
    options.each do |option|
      single = plain(option)
      if text_width(single, 9.5) > text_room / 2.0
        rows << [] if rows.last.any?
        rows.last << { lines: wrap(option, 9.5, text_room), offset: 0 }
        rows << []
        cursor = 0
        next
      end
      item_width = CHECKBOX + 6 + text_width(single, 9.5) + 18
      if cursor.positive? && cursor + item_width > width
        rows << []
        cursor = 0
      end
      rows.last << { lines: [ single ], offset: cursor }
      cursor += item_width
    end
    rows.reject(&:empty?)
  end

  def section_heading(title, note: nil)
    note_room = note ? text_width(note, 8) + 16 : 0
    lines = wrap(title.upcase, 10.5, CONTENT_WIDTH - 20 - note_room, bold: true)
    band = 22 + ((lines.size - 1) * 13)
    draw = lambda do |top|
      band_bottom = top - band
      out = [ fill(PAPER, MARGIN_X, band_bottom, CONTENT_WIDTH, band), fill(CRIMSON, MARGIN_X, band_bottom, 4, band) ]
      lines.each_with_index { |line, index| out << text(MARGIN_X + 12, top - 15 - (index * 13), line, size: 10.5, bold: true) }
      if note
        out << text(MARGIN_X + CONTENT_WIDTH - 8 - text_width(note, 8), top - 14.5, note, size: 8, color: INK_SOFT)
      end
      out
    end
    Block.new(height: band + 12, draw: draw, keep_with_next: true)
  end

  # A section name from the form builder (up to 80 characters), wrapped to the page.
  def subsection_heading(title)
    lines = wrap(title, 10.5, CONTENT_WIDTH, bold: true)
    rule_y = 16 + ((lines.size - 1) * 13)
    draw = lambda do |top|
      lines.each_with_index.map { |line, index| text(MARGIN_X, top - 12 - (index * 13), line, size: 10.5, bold: true, color: CRIMSON_DARK) } +
        [ stroke_line(KRAFT, MARGIN_X, top - rule_y, CONTENT_WIDTH, 0.6) ]
    end
    Block.new(height: rule_y + 8, draw: draw, keep_with_next: true)
  end

  # One labelled box, or several side by side (widths as fractions of the row).
  def box_row(items)
    gap = 12
    available = CONTENT_WIDTH - (gap * (items.size - 1))
    draw = lambda do |top|
      x = MARGIN_X
      items.flat_map do |label, fraction|
        width = available * fraction
        cell = [ text(x, top - 9, label, size: 8, color: INK_SOFT, bold: true), box(x, top - 12 - BOX_HEIGHT, width, BOX_HEIGHT) ]
        x += width + gap
        cell
      end
    end
    Block.new(height: 12 + BOX_HEIGHT + 10, draw: draw, keep_with_next: false)
  end

  def checkbox_statement(statement)
    lines = wrap(statement, 9.5, CONTENT_WIDTH - CHECKBOX - 8)
    draw = lambda do |top|
      out = [ box(MARGIN_X, top - CHECKBOX - 2, CHECKBOX, CHECKBOX) ]
      lines.each_with_index { |line, index| out << text(MARGIN_X + CHECKBOX + 8, top - 10 - (index * 12), line, size: 9.5) }
      out
    end
    Block.new(height: (lines.size * 12) + 12, draw: draw, keep_with_next: true)
  end

  def signature_block
    draw = lambda do |top|
      line_y = top - 30
      sign_width = CONTENT_WIDTH * 0.62
      date_x = MARGIN_X + sign_width + 24
      [
        stroke_line(INK, MARGIN_X, line_y, sign_width, 0.9),
        text(MARGIN_X, line_y - 11, "Applicant signature *", size: 8, color: INK_SOFT),
        stroke_line(INK, date_x, line_y, MARGIN_X + CONTENT_WIDTH - date_x, 0.9),
        text(date_x, line_y - 11, "Date *", size: 8, color: INK_SOFT)
      ]
    end
    Block.new(height: 52, draw: draw, keep_with_next: false)
  end

  def hr_box
    draw = lambda do |top|
      height = 40
      bottom = top - height
      [
        "q #{KRAFT} RG 0.75 w [3 2] 0 d #{num(MARGIN_X)} #{num(bottom)} #{num(CONTENT_WIDTH)} #{height} re S Q",
        text(MARGIN_X + 10, top - 13, "FOR HR ONLY", size: 7.5, bold: true, color: INK_SOFT),
        text(MARGIN_X + 10, bottom + 9, "Received on ____________   by ____________   Added to the inbox as APP-________________", size: 8.5, color: INK_SOFT)
      ]
    end
    Block.new(height: 48, draw: draw, keep_with_next: false)
  end

  def text_line(line, size:, leading:, color: INK, bold: false)
    Block.new(height: leading, draw: ->(top) { [ text(MARGIN_X, top - size, line, size: size, color: color, bold: bold) ] }, keep_with_next: false)
  end

  def spacer(height)
    Block.new(height: height, draw: ->(_top) { [] }, keep_with_next: false)
  end

  # ---- Pages -------------------------------------------------------------------------------

  # Each page's drawing commands. A heading that would end a page goes over with what follows it,
  # unless that group is taller than a whole page: then the heading stays put rather than move on
  # to a page of its own.
  def paginate(blocks)
    pages = [ [] ]
    top = FIRST_PAGE_TOP
    blocks.each_with_index do |block, index|
      needed = block.height
      last = index
      while blocks[last].keep_with_next && blocks[last + 1]
        last += 1
        needed += blocks[last].height
      end
      needed = block.height if needed > PAGE_CAPACITY
      if top - needed < CONTENT_BOTTOM && pages.last.any?
        pages << []
        top = NEXT_PAGE_TOP
      end
      pages.last.concat(block.draw.call(top))
      top -= block.height
    end
    pages
  end

  def page_commands(body, index, count)
    header = index.zero? ? first_page_header : continued_header
    footer_text = "Ambros Inc. - Employment application - #{@job_posting.title}"
    page_words = "Page #{index + 1} of #{count}"
    footer = [
      stroke_line(KRAFT, MARGIN_X, 44, CONTENT_WIDTH, 0.6),
      text(MARGIN_X, 32, truncate(footer_text, 7.5, CONTENT_WIDTH - 80), size: 7.5, color: INK_SOFT),
      text(MARGIN_X + CONTENT_WIDTH - text_width(page_words, 7.5), 32, page_words, size: 7.5, color: INK_SOFT)
    ]
    (header + body + footer).join("\n")
  end

  def first_page_header
    branch = @job_posting.branch
    out = [ fill(CRIMSON, 0, PAGE_HEIGHT - 10, PAGE_WIDTH, 10) ]
    out << text(MARGIN_X, 742, "AMBROS", size: 28, bold: true, color: CRIMSON)
    out << text(MARGIN_X, 726, "Ambros Inc.  |  Employment application", size: 10, bold: true, color: INK_SOFT)
    title_width = @apply_url ? CONTENT_WIDTH - QR_SIZE - 16 : CONTENT_WIDTH
    title_lines = wrap(@job_posting.title, 16, title_width, bold: true).first(2)
    y = 700
    title_lines.each do |line|
      out << text(MARGIN_X, y, line, size: 16, bold: true)
      y -= 19
    end
    meta = [ branch.name, format_employment_type(@job_posting.employment_type), @job_posting.department, @job_posting.location_label ]
           .map(&:presence).compact.join("  |  ")
    out << text(MARGIN_X, y + 2, truncate(meta, 9.5, title_width), size: 9.5, color: INK_SOFT)
    instructions = "Fill this in by hand and bring it to #{branch.name}, or apply online."
    out << text(MARGIN_X, y - 13, truncate(instructions, 8.5, title_width),
                size: 8.5, color: INK_SOFT)
    if @apply_url
      qr_x = MARGIN_X + CONTENT_WIDTH - QR_SIZE
      out.concat(RewardQrCardPdfBuilder.qr_commands(@apply_url, x: qr_x, y: 640, size: QR_SIZE))
      caption = "Scan to apply online"
      out << text(qr_x + ((QR_SIZE - text_width(caption, 7.5)) / 2.0), 634, caption, size: 7.5, bold: true, color: INK_SOFT)
    end
    out << stroke_line(KRAFT, MARGIN_X, FIRST_PAGE_TOP + 4, CONTENT_WIDTH, 1.2)
    out
  end

  def continued_header
    [
      fill(CRIMSON, 0, PAGE_HEIGHT - 6, PAGE_WIDTH, 6),
      text(MARGIN_X, 758, "AMBROS", size: 13, bold: true, color: CRIMSON),
      text(MARGIN_X + 66, 758, truncate("Employment application - #{@job_posting.title} (continued)", 9, CONTENT_WIDTH - 66), size: 9, color: INK_SOFT),
      stroke_line(KRAFT, MARGIN_X, 748, CONTENT_WIDTH, 0.8)
    ]
  end

  # ---- Drawing -----------------------------------------------------------------------------

  def text(x, y, words, size:, bold: false, color: INK)
    "BT #{bold ? '/F2' : '/F1'} #{num(size)} Tf #{color} rg 1 0 0 1 #{num(x)} #{num(y)} Tm (#{escape_pdf_text(words)}) Tj ET"
  end

  def box(x, y, width, height)
    "q #{INK_SOFT} RG 0.8 w #{num(x)} #{num(y)} #{num(width)} #{num(height)} re S Q"
  end

  def fill(color, x, y, width, height)
    "q #{color} rg #{num(x)} #{num(y)} #{num(width)} #{num(height)} re f Q"
  end

  def stroke_line(color, x, y, width, line_width)
    "q #{color} RG #{num(line_width)} w #{num(x)} #{num(y)} m #{num(x + width)} #{num(y)} l S Q"
  end

  def rule(x, y, width)
    "q 0.75 G 0.5 w #{num(x)} #{num(y)} m #{num(x + width)} #{num(y)} l S Q"
  end

  def checkbox_with_label(x, top, label)
    [ box(x, top - CHECKBOX - 1, CHECKBOX, CHECKBOX), text(x + CHECKBOX + 6, top - 9.5, label, size: 9.5) ]
  end

  def num(value)
    rounded = value.to_f.round(2)
    rounded == rounded.to_i ? rounded.to_i.to_s : rounded.to_s
  end

  # ---- Text --------------------------------------------------------------------------------

  def assemble_pdf(streams)
    # Object 1: Catalog, Object 2: Pages, Object 3: Helvetica, Object 4: Helvetica-Bold
    # Per page: Page object + Content stream object
    objects = []
    page_ids = streams.each_index.map { |index| 5 + (2 * index) }
    objects << "<< /Type /Catalog /Pages 2 0 R >>"
    objects << "<< /Type /Pages /Kids [ #{page_ids.map { |id| "#{id} 0 R" }.join(' ')} ] /Count #{page_ids.length} >>"
    objects << "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
    objects << "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
    streams.each_with_index do |stream, index|
      objects << "<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 #{PAGE_WIDTH} #{PAGE_HEIGHT} ] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents #{page_ids[index] + 1} 0 R >>"
      objects << "<< /Length #{stream.bytesize} >>\nstream\n#{stream}\nendstream"
    end

    output = +"%PDF-1.4\n"
    offsets = []
    objects.each_with_index do |body, idx|
      offsets << output.bytesize
      output << "#{idx + 1} 0 obj\n#{body}\nendobj\n"
    end

    xref_offset = output.bytesize
    output << "xref\n0 #{objects.length + 1}\n"
    output << "0000000000 65535 f \n"
    offsets.each { |offset| output << format("%010d 00000 n \n", offset) }
    output << "trailer\n<< /Size #{objects.length + 1} /Root 1 0 R >>\n"
    output << "startxref\n#{xref_offset}\n%%EOF\n"
    output.b
  end

  def plain(str)
    sanitized = str.to_s.dup.force_encoding(Encoding::UTF_8).scrub(" ").gsub(/[‘’“”–—·]/, TYPOGRAPHY)
    I18n.transliterate(sanitized, replacement: " ")
        .encode("ASCII", invalid: :replace, undef: :replace, replace: " ")
        .gsub(/[[:cntrl:]]+/, " ") # tabs, line breaks, NUL, ESC, DEL: never raw bytes in the PDF
  end

  def escape_pdf_text(str)
    plain(str).gsub("\\") { "\\\\" }.gsub("(") { "\\(" }.gsub(")") { "\\)" }
  end

  def text_width(words, size, bold: false)
    RewardQrCardPdfBuilder.text_width(plain(words), size) * (bold ? BOLD_WIDTH_FACTOR : 1)
  end

  # Lines of `text` that each fit `width` points at `size` (a word longer than a line is split).
  def wrap(words_text, size, width, bold: false)
    words = plain(words_text).split(/\s+/).reject(&:empty?)
    return [ "" ] if words.empty?

    lines = []
    current = +""
    words = words.flat_map { |word| split_word(word, size, width, bold: bold) }
    words.each do |word|
      candidate = current.empty? ? word : "#{current} #{word}"
      if current.empty? || text_width(candidate, size, bold: bold) <= width
        current = candidate
      else
        lines << current
        current = +word
      end
    end
    lines << current unless current.empty?
    lines
  end

  # A word longer than a line, in pieces that each fit (nothing is cut off).
  def split_word(word, size, width, bold:)
    return [ word ] if text_width(word, size, bold: bold) <= width

    pieces = [ +"" ]
    word.each_char do |char|
      pieces << +"" if pieces.last.present? && text_width(pieces.last + char, size, bold: bold) > width
      pieces.last << char
    end
    pieces
  end

  def truncate(words, size, width, bold: false)
    ascii = plain(words)
    return ascii if text_width(ascii, size, bold: bold) <= width

    ascii = ascii[0...-1] while ascii.length.positive? && text_width("#{ascii.rstrip}...", size, bold: bold) > width
    "#{ascii.rstrip}..."
  end

  def format_employment_type(type)
    type.to_s.tr("_", " ").split.map(&:capitalize).join(" ")
  end
end
