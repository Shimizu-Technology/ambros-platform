require "rails_helper"

# Slice F0: each admin list says, per record, whether the public website shows it, so the admin's
# "See it on the website" link never opens a "not found" page. One query per list, not per row.
RSpec.describe "Admin lists' public visibility flags", type: :request do
  let!(:owner) { staff_with_roles!("owner") }
  let!(:guam) { Branch.create!(slug: "spec-pvf-guam", name: "Spec Guam", territory_code: "GU", timezone: "Pacific/Guam") }

  before { configure_test_clerk_jwks! }

  def list(path, key)
    get "/api/v1/admin/#{path}", headers: staff_headers(owner)
    expect(response).to have_http_status(:ok)
    response.parsed_body[key].index_by { |row| row["slug"] || row["id"] }
  end

  def category!(slug)
    BrandCategory.find_or_create_by!(slug: slug) do |c|
      c.name = slug.titleize
      # The column defaults to true and validation allows true only on regulated slugs.
      c.regulated_category = BrandCategory::REGULATED_SLUGS.include?(slug)
    end
  end

  it "brands: false for a shown brand whose category is hidden, in a fixed number of queries" do
    shown = Brand.create!(slug: "spec-pvf-shown", name: "Spec Shown", brand_category: category!("non-alcoholic"))
    in_hidden = Brand.create!(slug: "spec-pvf-hidden-cat", name: "Spec Hidden Cat", brand_category: category!("specialty-other"))
    category!("specialty-other").update!(active: false)

    rows = list("brands", "brands")
    expect(rows[shown.slug]["publicly_visible"]).to be(true)
    expect(rows[in_hidden.slug]["publicly_visible"]).to be(false)

    before_count = count_queries(matching: /FROM "brands"/) { get "/api/v1/admin/brands", headers: staff_headers(owner) }
    3.times { |i| Brand.create!(slug: "spec-pvf-more-#{i}", name: "Spec More #{i}", brand_category: category!("non-alcoholic")) }
    after_count = count_queries(matching: /FROM "brands"/) { get "/api/v1/admin/brands", headers: staff_headers(owner) }
    expect(after_count).to eq(before_count)
  end

  it "announcements: false once the island is hidden" do
    hidden_island = Branch.create!(slug: "spec-pvf-hidden", name: "Spec Hidden", territory_code: "MP", timezone: "Pacific/Guam")
    on_guam = Announcement.create!(title: "Spec Guam", body: "Synthetic", branch: guam, timezone: "Pacific/Guam", starts_at: 1.day.ago)
    on_hidden = Announcement.create!(title: "Spec Hidden", body: "Synthetic", branch: hidden_island, timezone: "Pacific/Guam", starts_at: 1.day.ago)
    hidden_island.update!(active: false)

    rows = list("announcements", "announcements")
    expect(rows[on_guam.id]["publicly_visible"]).to be(true)
    expect(rows[on_hidden.id]["publicly_visible"]).to be(false)
  end

  it "job postings: false after the closing time, even while still marked open" do
    open_job = JobPosting.create!(branch: guam, slug: "spec-pvf-open", title: "Open", employment_type: "full_time", summary: "Synthetic", status: "open")
    past = JobPosting.create!(branch: guam, slug: "spec-pvf-past", title: "Past", employment_type: "full_time", summary: "Synthetic",
                              status: "open", closes_at: 1.day.from_now)
    past.update_columns(closes_at: 1.minute.ago)

    rows = list("job_postings", "job_postings")
    expect(rows[open_job.slug]["publicly_visible"]).to be(true)
    expect(rows[past.slug]["publicly_visible"]).to be(false)
  end

  it "promotions: true only while running" do
    brand = promo_brand("spec-pvf-lager")
    running = create_promotion!(brands: [ brand ])
    scheduled = create_promotion!(brands: [ brand ], starts_at: 2.days.from_now, ends_at: 9.days.from_now)

    rows = list("promotions", "promotions")
    expect(rows[running.slug]["publicly_visible"]).to be(true)
    expect(rows[scheduled.slug]["publicly_visible"]).to be(false)
  end

  it "curated events: where each site shows it, and the same answer after an update" do
    ongoing = CuratedEvent.create!(slug: "spec-pvf-ongoing", title: "Ongoing", site_scope: "both", timezone: "Pacific/Guam",
                                   starts_at: 2.days.ago, ends_at: 2.days.from_now, summary: "Synthetic", source_kind: "curated")

    rows = list("curated_events", "curated_events")
    expect(rows[ongoing.slug]["public_on"]).to eq("ambros" => true, "current" => false)

    patch "/api/v1/admin/curated_events/#{ongoing.id}", params: { curated_event: { active: false } }.to_json,
                                                        headers: staff_headers(owner).merge("Content-Type" => "application/json")
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body.dig("curated_event", "public_on")).to eq("ambros" => false, "current" => false)
  end
end
