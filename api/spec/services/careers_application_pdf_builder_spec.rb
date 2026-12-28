require "rails_helper"

RSpec.describe CareersApplicationPdfBuilder do
  let!(:branch) do
    Branch.create!(
      slug: "guam-pdf-spec",
      name: "Ambros Inc. · Guam",
      territory_code: "GU",
      timezone: "Pacific/Guam",
      active: true
    )
  end

  let!(:posting) do
    JobPosting.create!(
      branch: branch,
      slug: "pdf-escaping-spec",
      title: "Håfa Adai Route Driver (Guam) \\",
      department: "Delivery \\ Logistics",
      employment_type: "full_time",
      location_label: "Hagåtña (Main)",
      summary: "Synthetic PDF escaping test posting.",
      custom_fields_json: [
        {
          "key" => "route_notes",
          "label" => "Notes with (parens) & backslash \\",
          "help_text" => "Line one\nLine two — Håfa Adai!",
          "field_type" => "text",
          "required" => false
        }
      ],
      status: "open"
    )
  end

  let(:apply_url) { "https://ambros.example.test/careers/pdf-escaping-spec/apply" }

  def build_pdf(job: posting, notice: "Keep it safe.", version: "2026-12-v4", url: apply_url)
    described_class.build(job_posting: job, privacy_notice: notice, notice_version: version, apply_url: url)
  end

  # Every string drawn, in page order.
  def drawn_text(pdf)
    pdf.scan(/\((.*?)\) Tj/).flatten.map { |s| s.gsub("\\(", "(").gsub("\\)", ")").gsub("\\\\", "\\") }
  end

  def page_streams(pdf)
    pdf.scan(/stream\n(.*?)\nendstream/m).flatten
  end

  it "properly escapes backslashes, parentheses, newlines, and transliterates Latin diacritics in PDF streams" do
    pdf = build_pdf(notice: "Håfa Adai! Keep (records) safe \\ retained 12 months.\nNo leaks.")

    expect(pdf.byteslice(0, 8)).to eq("%PDF-1.4")
    expect(pdf).to include("%%EOF")

    # Diacritics transliterated cleanly (never replaced by blank space)
    expect(pdf).to include("Hafa Adai")
    expect(pdf).not_to include("H fa Adai")
    expect(pdf).to include("Hagatna")
    expect(pdf).to include("Ambros Inc. - Guam")

    # Parentheses and trailing backslash escaped safely so Tj string literals stay valid
    expect(pdf).to include("(Hafa Adai Route Driver \\(Guam\\) \\\\) Tj")
    expect(pdf).to include("1. Notes with \\(parens\\) & backslash \\\\) Tj")
    expect(pdf).to include("Keep \\(records\\) safe \\\\ retained 12 months. No leaks.")
  end

  it "prints a branded form: sections, boxes for each kind of answer, the notice version, a signature line and page numbers" do
    posting.update!(custom_fields_json: [
      { "key" => "shift", "label" => "Which shifts can you work?", "field_type" => "select",
        "options" => %w[Mornings Nights Weekends], "required" => true, "section" => "Availability" },
      { "key" => "start", "label" => "When could you start?", "field_type" => "date_month_year", "section" => "Availability" },
      { "key" => "licence", "label" => "Do you hold a driver's licence?", "field_type" => "yes_no", "required" => true },
      { "key" => "story", "label" => "Tell us about your last job.", "field_type" => "textarea" }
    ])
    pdf = build_pdf(notice: "**How we handle your application.** Read the [Privacy Policy](/privacy).")
    text = drawn_text(pdf)

    expect(text).to include("AMBROS", "ABOUT YOU", "QUESTIONS FOR THIS JOB", "PRIVACY NOTICE AND YOUR SIGNATURE")
    expect(text).to include("Full name *", "Email *", "Phone *", "Mailing address", "* Required")
    expect(text).to include("Availability", "1. Which shifts can you work? *", "Mornings", "Nights", "Weekends")
    expect(text).to include("Month / Year (MM / YYYY)", "3. Do you hold a driver's licence? *", "Yes", "No")
    expect(text).to include("Applicant notice version 2026-12-v4", "Applicant signature *", "Date *")
    expect(text.join(" ")).to include("How we handle your application. Read the Privacy Policy.")
    expect(text.join(" ")).not_to include("**")
    # Crimson brand colour and filled section bands.
    expect(pdf).to include("0.890 0.149 0.153 rg")

    page_count = pdf[%r{/Type /Pages /Kids \[[^\]]*\] /Count (\d+)}, 1].to_i
    expect(page_count).to eq(page_streams(pdf).size)
    expect(text.grep(/\APage \d+ of \d+\z/)).to eq((1..page_count).map { |n| "Page #{n} of #{page_count}" })
  end

  it "prints the published headquarters address for HQ postings and the full policy URL" do
    hq = Branch.find_or_initialize_by(slug: "guam-hq")
    hq.update!(name: "Synthetic Guam HQ", territory_code: "GU", timezone: "Pacific/Guam",
               address: "100 Sample Road\nTest Town, GU", active: true)
    posting.branch = hq
    text = drawn_text(build_pdf).join(" ")
    expect(text).to include("Drop off at Guam HQ reception, 100 Sample Road, Test Town, GU")
    expect(text).to include("https://ambros.example.test/privacy", "* I've read the applicant notice")
    expect(text).to include("bring it to Synthetic Guam HQ")
  end

  it "directs other applicants to the posting's branch in the header and drop-off instructions" do
    branch.update!(slug: "saipan-test", name: "Sample Saipan", address: "12 Sample Road\nSaipan")
    allow(SiteSetting).to receive(:public_headquarters).and_return({ address: "Wrong address" })
    text = drawn_text(build_pdf).join(" ")
    expect(text).to include("bring it to Sample Saipan", "Drop off at Sample Saipan reception, 12 Sample Road, Saipan")
    expect(text).not_to include("Guam HQ", "Wrong address")
  end

  it "uses the branch office and published phone when there is no street address" do
    branch.update!(slug: "saipan-test", name: "Sample Saipan", address: nil, phone: "000-0100")
    expect(drawn_text(build_pdf).join(" ")).to include("Drop off at the Sample Saipan office, 000-0100")
    branch.update!(phone: nil)
    expect(drawn_text(build_pdf)).to include("Drop off at the Sample Saipan office")
  end

  it "omits unpublished contact details when a branch is inactive" do
    branch.update!(active: false, address: "Unpublished road", phone: "000-0101")
    expect(drawn_text(build_pdf).join(" ")).not_to include("Unpublished road", "000-0101")
  end

  it "only marks the questions section when at least one question is required" do
    expect(drawn_text(build_pdf).count("* Required")).to eq(1)
    posting.update!(custom_fields_json: [ posting.custom_fields_json.first.merge("required" => true) ])
    expect(drawn_text(build_pdf).count("* Required")).to eq(2)
  end

  it "runs a long form over several numbered pages, each page drawn inside its margins" do
    fields = (1..25).map { |n| { "key" => "q#{n}", "label" => "Question number #{n}", "field_type" => "textarea" } }
    posting.update!(custom_fields_json: fields)
    pdf = build_pdf
    streams = page_streams(pdf)

    expect(streams.size).to be >= 4
    expect(drawn_text(pdf).last).to eq("Page #{streams.size} of #{streams.size}")
    expect(drawn_text(pdf)).to include("25. Question number 25")
    streams.each do |stream|
      ys = stream.scan(/1 0 0 1 [\d.]+ ([\d.]+) Tm/).flatten.map(&:to_f)
      expect(ys.min).to be >= 30
      expect(ys.max).to be <= 760
    end
  end

  # A job that isn't saved, so a test can use field shapes at the validator's limits.
  def unsaved_job(fields)
    JobPosting.new(branch: branch, slug: "pdf-limits", title: "Limits Role", employment_type: "full_time", custom_fields_json: fields)
  end

  it "prints two long choices that differ only at the end in full, never cut to the same words" do
    # The longest a choice may be (100 characters), and as wide as letters get.
    long_a = "#{'M' * 99}A"
    long_b = "#{'M' * 99}B"
    job = unsaved_job([ { "key" => "shift", "label" => "Shift", "field_type" => "select", "options" => [ long_a, long_b, "Nights" ] } ])
    text = drawn_text(build_pdf(job: job)).join(" ")

    expect(text.delete(" ")).to include(long_a, long_b)
    expect(text).to include("Nights")
    expect(text).not_to include("...")
  end

  it "wraps a long section name inside the page" do
    section = "WAREHOUSE WORK WEEKENDS WHOLESALE MOWING WAREHOUSE WORK WEEKENDS WHOLESALE MOWING"[0, 80]
    job = unsaved_job([ { "key" => "q", "label" => "Question", "field_type" => "text", "section" => section } ])
    stream = page_streams(build_pdf(job: job)).first
    runs = stream.scan(/1 0 0 1 ([\d.]+) [\d.]+ Tm \((.*?)\) Tj/)
    section_runs = runs.select { |_x, words| section.include?(words) && words.length > 5 }
    expect(section_runs.size).to be >= 2
    expect(section_runs.map(&:last).join(" ")).to eq(section)
    section_runs.each do |x, words|
      width = RewardQrCardPdfBuilder.text_width(words, 10.5) * described_class::BOLD_WIDTH_FACTOR
      expect(x.to_f + width).to be <= described_class::PAGE_WIDTH - described_class::MARGIN_X
    end
  end

  it "never leaves a page with only a heading when a question is taller than a page" do
    options = (1..90).map { |n| "Choice number #{n} with a fairly long description #{n}" }
    job = unsaved_job([
      { "key" => "a", "label" => "First", "field_type" => "textarea", "section" => "Opening" },
      { "key" => "b", "label" => "Pick every one that applies", "field_type" => "select", "options" => options, "section" => "Big list" }
    ])
    pdf = build_pdf(job: job)
    streams = page_streams(pdf)
    expect(streams.size).to be >= 3
    streams.each do |stream|
      words = stream.scan(/\((.*?)\) Tj/).flatten
      body = words.reject { |w| w.match?(/\APage \d+ of \d+\z|\AAMBROS\z|Employment application/) }
      expect(body.size).to be > 1
    end
    expect(drawn_text(pdf)).to include("Choice number 90 with a fairly long description 90")
    streams.each do |stream|
      ys = stream.scan(/1 0 0 1 [\d.]+ ([\d.]+) Tm/).flatten.map(&:to_f)
      expect(ys.min).to be >= 30
    end
  end

  # Rebuilds the drawn QR from its rectangles (module units) and compares it with the QR the apply
  # link encodes, so the printed square opens exactly that page.
  it "draws a QR on the first page that encodes the job's apply link" do
    pdf = build_pdf
    first_page = page_streams(pdf).first
    rects = first_page[/ cm 0 g\n(.*?)\nf Q/m, 1]
    expect(rects).to be_present

    qr = RQRCodeCore::QRCode.new(apply_url, level: :m)
    count = qr.module_count
    grid = Array.new(count) { Array.new(count, false) }
    rects.scan(/(\d+) (\d+) (\d+) 1 re/).each do |x, y, width|
      row = count - 1 - y.to_i
      width.to_i.times { |offset| grid[row][x.to_i + offset] = true }
    end
    expect(grid).to eq(Array.new(count) { |row| Array.new(count) { |col| qr.checked?(row, col) } })
    expect(drawn_text(pdf)).to include("Scan to apply online")
    expect(page_streams(pdf).drop(1).join).not_to include(" cm 0 g")
  end

  it "leaves the QR off when there's no site address to point it at" do
    pdf = build_pdf(url: nil)
    expect(pdf).not_to include(" cm 0 g")
    expect(drawn_text(pdf)).not_to include("Scan to apply online")
    text = drawn_text(pdf).join(" ")
    expect(text).not_to include("I've read the applicant notice and the Privacy Policy")
    expect(text).to include("Applicant signature *", "the information I'm giving is true and complete.")
  end

  describe ".apply_url_for" do
    it "uses AMBROS_SITE_URL, and only https once the platform mode is enforced" do
      expect(described_class.apply_url_for(posting, env: { "AMBROS_SITE_URL" => "https://ambros.example.test/" }))
        .to eq("https://ambros.example.test/careers/pdf-escaping-spec/apply")
      expect(described_class.apply_url_for(posting, env: {})).to eq("http://localhost:5173/careers/pdf-escaping-spec/apply")
      expect(described_class.apply_url_for(posting, env: { "PLATFORM_MODE_ENFORCE" => "true" })).to be_nil
      expect(described_class.apply_url_for(posting, env: { "PLATFORM_MODE_ENFORCE" => "true", "AMBROS_SITE_URL" => "http://insecure.test" })).to be_nil
    end
  end

  it "prints the server's current notice version when none is given" do
    pdf = described_class.build(job_posting: posting, privacy_notice: "Notice.", apply_url: nil)
    expect(drawn_text(pdf)).to include("Applicant notice version #{SiteSetting.current.applicant_notice_version}")
  end
end
