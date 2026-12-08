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

  it "properly escapes backslashes, parentheses, newlines, and transliterates Latin diacritics in PDF streams" do
    pdf = described_class.build(
      job_posting: posting,
      privacy_notice: "Håfa Adai! Keep (records) safe \\ retained 12 months.\nNo leaks."
    )

    expect(pdf.byteslice(0, 8)).to eq("%PDF-1.4")
    expect(pdf).to include("%%EOF")

    # Diacritics transliterated cleanly (never replaced by blank space)
    expect(pdf).to include("Hafa Adai")
    expect(pdf).not_to include("H fa Adai")
    expect(pdf).to include("Hagatna")

    # Parentheses and trailing backslash escaped safely so Tj string literals stay valid
    expect(pdf).to include("Position: Hafa Adai Route Driver \\(Guam\\) \\\\) Tj")
    expect(pdf).to include("Notes with \\(parens\\) & backslash \\\\) Tj")
    expect(pdf).to include("Keep \\(records\\) safe \\\\ retained 12 months. No leaks.")
  end
end
