class CareersApplicationPdfBuilder
  PAGE_WIDTH = 612
  PAGE_HEIGHT = 792
  MARGIN_X = 50
  TOP_Y = 744
  BOTTOM_Y = 64
  MAX_CHARS_PER_LINE = 86

  def self.build(job_posting:, privacy_notice:)
    new(job_posting: job_posting, privacy_notice: privacy_notice).build
  end

  def initialize(job_posting:, privacy_notice:)
    @job_posting = job_posting
    @privacy_notice = privacy_notice.to_s.strip
  end

  def build
    lines = compose_lines
    pages = paginate(lines)
    assemble_pdf(pages)
  end

  private

  def compose_lines
    items = []
    branch = @job_posting.branch

    items << { font: :bold, size: 16, text: "AMBROS INC. - EMPLOYMENT APPLICATION", gap: 22 }
    items << { font: :regular, size: 10, text: "Generations serving Micronesia. | Printable Walk-In / Drop-Off Form", gap: 18 }
    items << { font: :bold, size: 12, text: "Position: #{@job_posting.title}", gap: 16 }
    items << {
      font: :regular,
      size: 10,
      text: "Branch: #{branch.name} (#{branch.territory_code}) | Type: #{format_employment_type(@job_posting.employment_type)}",
      gap: 14
    }
    if @job_posting.department.present? || @job_posting.location_label.present?
      meta = [
        (@job_posting.department.present? ? "Department: #{@job_posting.department}" : nil),
        (@job_posting.location_label.present? ? "Location: #{@job_posting.location_label}" : nil)
      ].compact.join(" | ")
      items << { font: :regular, size: 10, text: meta, gap: 14 }
    end

    items << { font: :regular, size: 10, text: "-" * 86, gap: 16 }
    items << { font: :bold, size: 11, text: "APPLICANT INFORMATION", gap: 16 }
    items << { font: :regular, size: 10, text: "Full Name: ____________________________________________________________________", gap: 20 }
    items << { font: :regular, size: 10, text: "Email Address: ________________________________________________________________", gap: 20 }
    items << { font: :regular, size: 10, text: "Phone Number: _________________________________________________________________", gap: 20 }
    items << { font: :regular, size: 10, text: "Mailing Address: ______________________________________________________________", gap: 22 }

    fields = @job_posting.effective_fields
    if fields.any?
      items << { font: :bold, size: 11, text: "POSITION QUESTIONS", gap: 16 }
      fields.each_with_index do |field, idx|
        required_tag = field["required"] ? " (Required)" : ""
        wrap_text("#{idx + 1}. #{field['label']}#{required_tag}", MAX_CHARS_PER_LINE).each do |line|
          items << { font: :bold, size: 10, text: line, gap: 14 }
        end

        if field["help_text"].present?
          wrap_text("   Note: #{field['help_text']}", MAX_CHARS_PER_LINE).each do |line|
            items << { font: :regular, size: 9, text: line, gap: 12 }
          end
        end

        case field["field_type"]
        when "yes_no"
          items << { font: :regular, size: 10, text: "   [  ] Yes      [  ] No", gap: 18 }
        when "checkbox"
          items << { font: :regular, size: 10, text: "   [  ] Checked / Confirmed", gap: 18 }
        when "select"
          opts = Array(field["options"]).map { |opt| "[  ] #{opt}" }.join("   ")
          wrap_text("   #{opts}", MAX_CHARS_PER_LINE).each do |line|
            items << { font: :regular, size: 10, text: line, gap: 16 }
          end
        when "textarea"
          items << { font: :regular, size: 10, text: "   __________________________________________________________________________", gap: 16 }
          items << { font: :regular, size: 10, text: "   __________________________________________________________________________", gap: 20 }
        when "date_month_year"
          items << { font: :regular, size: 10, text: "   Month / Year (MM/YYYY): _______________________", gap: 18 }
        else
          items << { font: :regular, size: 10, text: "   __________________________________________________________________________", gap: 18 }
        end
      end
    end

    items << { font: :regular, size: 10, text: "-" * 86, gap: 16 }
    items << { font: :bold, size: 11, text: "APPLICANT PRIVACY NOTICE & CERTIFICATION", gap: 15 }
    notice_text = @privacy_notice.presence ||
                  "Information submitted on this application is accessible only to authorized Human Resources staff and retained for 12 months in accordance with applicable recordkeeping requirements."
    wrap_text(notice_text, MAX_CHARS_PER_LINE).each do |line|
      items << { font: :regular, size: 9, text: line, gap: 12 }
    end

    items << { font: :regular, size: 9, text: "I certify that the information provided in this application is accurate and complete.", gap: 20 }
    items << { font: :regular, size: 10, text: "Applicant Signature: _____________________________________   Date: _______________", gap: 18 }
    items << { font: :regular, size: 9, text: "Submit online at /careers/#{@job_posting.slug}/apply or drop off at #{branch.name}.", gap: 14 }
    items
  end

  def paginate(items)
    pages = []
    current_page = []
    y = TOP_Y

    items.each do |item|
      if y - item[:gap] < BOTTOM_Y && current_page.any?
        pages << current_page
        current_page = []
        y = TOP_Y
      end
      current_page << item.merge(y: y)
      y -= item[:gap]
    end

    pages << current_page if current_page.any?
    pages
  end

  def assemble_pdf(pages)
    # Object 1: Catalog, Object 2: Pages, Object 3: Helvetica, Object 4: Helvetica-Bold
    # Per page: Page object + Content stream object
    objects = []
    page_object_ids = []

    next_id = 5
    page_entries = pages.map do |page_items|
      page_id = next_id
      content_id = next_id + 1
      next_id += 2
      page_object_ids << page_id
      { page_id: page_id, content_id: content_id, items: page_items }
    end

    objects << "<< /Type /Catalog /Pages 2 0 R >>"
    kids = page_object_ids.map { |id| "#{id} 0 R" }.join(" ")
    objects << "<< /Type /Pages /Kids [ #{kids} ] /Count #{page_object_ids.length} >>"
    objects << "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
    objects << "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>"

    page_entries.each do |entry|
      stream = build_page_stream(entry[:items])
      objects << "<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 #{PAGE_WIDTH} #{PAGE_HEIGHT} ] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents #{entry[:content_id]} 0 R >>"
      objects << "<< /Length #{stream.bytesize} >>\nstream\n#{stream}\nendstream"
    end

    output = +"%PDF-1.4\n"
    offsets = [ 0 ]

    objects.each_with_index do |body, idx|
      offsets << output.bytesize
      output << "#{idx + 1} 0 obj\n#{body}\nendobj\n"
    end

    xref_offset = output.bytesize
    output << "xref\n0 #{objects.length + 1}\n"
    output << "0000000000 65535 f \n"
    offsets[1..].each do |offset|
      output << format("%010d 00000 n \n", offset)
    end

    output << "trailer\n<< /Size #{objects.length + 1} /Root 1 0 R >>\n"
    output << "startxref\n#{xref_offset}\n%%EOF\n"
    output.b
  end

  def build_page_stream(items)
    commands = [ "BT" ]
    items.each do |item|
      font_key = item[:font] == :bold ? "/F2" : "/F1"
      commands << "#{font_key} #{item[:size]} Tf"
      commands << "1 0 0 1 #{MARGIN_X} #{item[:y]} Tm"
      commands << "(#{escape_pdf_text(item[:text])}) Tj"
    end
    commands << "ET"
    commands.join("\n")
  end

  def escape_pdf_text(str)
    sanitized = str.to_s
                   .tr("\u2018\u2019\u201C\u201D\u2013\u2014", "''\"\"--")
    transliterated = I18n.transliterate(sanitized, replacement: " ")
    ascii = transliterated
            .encode("ASCII", invalid: :replace, undef: :replace, replace: " ")
            .gsub(/[\r\n\t]+/, " ")
    ascii.gsub("\\") { "\\\\" }.gsub("(") { "\\(" }.gsub(")") { "\\)" }
  end

  def wrap_text(text, width)
    words = text.to_s.split(/\s+/)
    return [ "" ] if words.empty?

    lines = []
    current = +""
    words.each do |word|
      if current.empty?
        current << word
      elsif current.length + 1 + word.length <= width
        current << " " << word
      else
        lines << current
        current = +word
      end
    end
    lines << current unless current.empty?
    lines
  end

  def format_employment_type(type)
    type.to_s.tr("_", " ").split.map(&:capitalize).join(" ")
  end
end
