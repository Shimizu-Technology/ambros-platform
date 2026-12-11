require "rails_helper"

# GET /api/v1/admin/audit_logs (the Activity log): plain sentences beside the raw fields, and the
# who / area / date / automatic filters applied on the server.
RSpec.describe "Admin activity log", type: :request do
  let!(:owner) { staff_with_roles!("owner").tap { |user| user.update!(full_name: "Sam Example") } }
  let!(:editor) { staff_with_roles!("ambros-site-editor").tap { |user| user.update!(full_name: "Ana Example") } }
  let!(:read_only) { staff_with_roles!("read-only") }
  let(:guam) { ActiveSupport::TimeZone["Pacific/Guam"] }

  before { configure_test_clerk_jwks! }

  include ActiveSupport::Testing::TimeHelpers

  # Audit rows are append-only (a database trigger refuses updates), so each is written at its time.
  def entry!(action, by:, at:, target_type: "Brand", target_id: 999_901, metadata: {})
    travel_to(at) do
      AuditLog.record!(actor: by.is_a?(StaffUser) ? by : nil, actor_role: by.is_a?(StaffUser) ? nil : by,
                       action: action, target_type: target_type, target_id: target_id, metadata: metadata)
    end
  end

  # Other specs commit audit rows dated today, so every query here stays inside the fixtures' month
  # unless it names its own dates.
  def fetch(params = {})
    params = { from: "2019-03-01", to: "2019-03-31" }.merge(params) unless params.key?(:from) || params.key?(:to)
    get "/api/v1/admin/audit_logs", params: params, headers: staff_headers(owner)
    expect(response).to have_http_status(:ok), response.body
    response.parsed_body
  end

  def actions(body)
    body["audit_logs"].map { |entry| entry["action"] }
  end

  let!(:fixtures) do
    {
      brand: entry!("brand.created", by: editor, at: guam.local(2019, 3, 8, 9), metadata: { slug: "island-lager" }),
      staff: entry!("staff.invited", by: owner, at: guam.local(2019, 3, 9, 0, 30), target_type: "StaffUser", target_id: editor.id),
      job: entry!("careers.job_posting.created", by: owner, at: guam.local(2019, 3, 9, 23, 30),
                                                 target_type: "JobPosting", metadata: { slug: "night-driver", status: "draft" }),
      seed: entry!("cms.seed_bundle_loaded", by: "system", at: guam.local(2019, 3, 10, 8), target_type: "CmsSeedBundle", target_id: "seed"),
      purge: entry!("careers.retention_purge", by: "system", at: guam.local(2019, 3, 10, 3), target_type: "JobApplication",
                                               target_id: "batch", metadata: { purged_count: 2 }),
      member: entry!("consumer.account_closed", by: "consumer", at: guam.local(2019, 3, 7, 12), target_type: "ConsumerAccount")
    }
  end

  it "returns each entry's sentence, actor, area and automatic flag beside the raw fields" do
    body = fetch
    brand = body["audit_logs"].find { |entry| entry["action"] == "brand.created" }
    expect(brand).to include(
      "summary" => "Ana Example added the brand Island Lager",
      "actor" => { "kind" => "staff", "name" => "Ana Example", "staff_user_id" => editor.id },
      "area" => { "key" => "ambros", "label" => "Ambros site" },
      "automatic" => false,
      "target_type" => "Brand",
      "request_id" => nil
    )
    expect(body["filters"]["people"]).to include({ "id" => editor.id, "name" => "Ana Example" }, { "id" => owner.id, "name" => "Sam Example" })
    expect(body["filters"]["areas"].map { |area| area["label"] })
      .to eq([ "Staff & roles", "Ambros site", "Current Guam", "HR & careers", "Inquiries", "Rewards", "System" ])
  end

  describe "filters" do
    it "narrows to one person, to Automatic, or to Rewards members" do
      expect(actions(fetch(actor: owner.id))).to contain_exactly("staff.invited", "careers.job_posting.created")
      expect(actions(fetch(actor: "system"))).to contain_exactly("cms.seed_bundle_loaded", "careers.retention_purge")
      expect(actions(fetch(actor: "member"))).to eq([ "consumer.account_closed" ])
    end

    it "narrows to one area, by action prefix" do
      expect(actions(fetch(area: "careers"))).to contain_exactly("careers.job_posting.created", "careers.retention_purge")
      expect(actions(fetch(area: "staff"))).to eq([ "staff.invited" ])
      expect(actions(fetch(area: "rewards"))).to eq([ "consumer.account_closed" ])
    end

    it "files a Members lookup (slice M1) under Rewards, not System" do
      entry!("member.lookup", by: owner, at: guam.local(2019, 3, 11, 9))
      expect(AuditLogVocabulary.area_for("member.lookup").key).to eq("rewards")
      expect(actions(fetch(area: "rewards"))).to contain_exactly("consumer.account_closed", "member.lookup")
      expect(actions(fetch(area: "system"))).not_to include("member.lookup")
    end

    it "puts actions with no known area under System" do
      entry!("mystery.thing", by: owner, at: guam.local(2019, 3, 10, 9))
      expect(actions(fetch(area: "system"))).to contain_exactly("cms.seed_bundle_loaded", "mystery.thing")
    end

    it "treats an underscore in an area prefix as a plain character" do
      entry!("rewardsx.thing", by: owner, at: guam.local(2019, 3, 10, 9))
      expect(actions(fetch(area: "rewards"))).to eq([ "consumer.account_closed" ])
    end

    it "takes from and to as whole Guam calendar days" do
      # 2019-03-09 in Guam runs from 03-08 14:00 UTC to 03-09 14:00 UTC.
      expect(actions(fetch(from: "2019-03-09", to: "2019-03-09"))).to contain_exactly("staff.invited", "careers.job_posting.created")
      expect(actions(fetch(from: "2019-03-10", to: "2019-03-31"))).to contain_exactly("cms.seed_bundle_loaded", "careers.retention_purge")
      expect(actions(fetch(from: "2019-03-01", to: "2019-03-08"))).to contain_exactly("brand.created", "consumer.account_closed")
    end

    it "hides Automatic entries when asked, unless Automatic is the person chosen" do
      expect(actions(fetch(include_automatic: "false"))).not_to include("cms.seed_bundle_loaded", "careers.retention_purge")
      expect(fetch(include_automatic: "false")["pagination"]["total_count"]).to eq(4)
      expect(actions(fetch(include_automatic: "false", actor: "system"))).to contain_exactly("cms.seed_bundle_loaded", "careers.retention_purge")
    end

    it "keeps a staff member's entries when their role happens to be called system" do
      staff_as_system = travel_to(guam.local(2019, 3, 10, 9)) do
        AuditLog.record!(actor: owner, actor_role: "system", action: "brand.created", target_type: "Brand",
                         target_id: 999_902, metadata: { slug: "reef-lager" })
      end
      ids = fetch(include_automatic: "false")["audit_logs"].map { |entry| entry["id"] }
      expect(ids).to include(staff_as_system.id)
      expect(ids).not_to include(fixtures[:seed].id, fixtures[:purge].id)
    end

    it "shows the last page when asked for one past the end" do
      body = fetch(per_page: 2, page: 99)
      expect(body["pagination"]).to include("page" => 3, "total_pages" => 3)
      expect(body["audit_logs"].size).to eq(2)
      expect(fetch(per_page: 2, page: -4)["pagination"]["page"]).to eq(1)
    end

    it "answers page 1 of 1 when a filter matches nothing, whatever page was asked for" do
      body = fetch(area: "inquiries", page: 5)
      expect(body["audit_logs"]).to eq([])
      expect(body["pagination"]).to include("page" => 1, "total_count" => 0, "total_pages" => 1)
    end

    it "combines filters and counts pages from the filtered total" do
      body = fetch(area: "careers", actor: owner.id, from: "2019-03-09", to: "2019-03-10", per_page: 1)
      expect(actions(body)).to eq([ "careers.job_posting.created" ])
      expect(body["pagination"]).to include("total_count" => 1, "total_pages" => 1)
    end

    it "answers a filter it can't read in plain words" do
      [ { area: "everything" }, { actor: "bob" }, { from: "12/09/2026" }, { from: "2019-03-10", to: "2019-03-01" } ].each do |params|
        get "/api/v1/admin/audit_logs", params: params, headers: staff_headers(owner)
        expect(response).to have_http_status(:unprocessable_content), params.inspect
        expect(response.parsed_body["code"]).to eq("invalid_filter")
        expect(response.parsed_body["message"]).not_to match(/_|Date::|Error/)
      end
    end
  end

  it "takes dates only as YYYY-MM-DD, and answers anything else in plain words" do
    [ { from: "20190301" }, { from: "2019-W10-1" }, { to: "999999-01-01" }, { from: "2019-03-01T00:00" } ].each do |params|
      get "/api/v1/admin/audit_logs", params: params, headers: staff_headers(owner)
      expect(response).to have_http_status(:unprocessable_content), params.inspect
      expect(response.parsed_body).to include("code" => "invalid_filter", "message" => "Dates must look like 2026-12-10.")
    end
  end

  it "keeps the permission check: no audit-log access, no entries" do
    get "/api/v1/admin/audit_logs", headers: staff_headers(read_only)
    expect(response).to have_http_status(:forbidden)
    get "/api/v1/admin/audit_logs", headers: staff_headers(editor), params: { area: "staff" }
    expect(response).to have_http_status(:forbidden)
  end

  it "adds names only to the response; a real write's stored metadata stays name-free and unchanged" do
    category = BrandCategory.find_or_create_by!(slug: "beer") do |record|
      record.name = "Synthetic beer"
      record.regulated_category = true
      record.sort_order = 10
    end
    post "/api/v1/admin/brands", params: { brand_category_id: category.id, slug: "spec-reef-lager", name: "Spec Reef Lager" },
                                 headers: staff_headers(owner), as: :json
    expect(response).to have_http_status(:created)
    stored = -> { AuditLog.connection.select_rows("SELECT id, metadata_json::text FROM audit_logs ORDER BY id") }
    before_read = stored.call

    body = fetch(action_filter: "brand.created", from: Date.current.prev_day.iso8601)
    expect(body["audit_logs"].first["summary"]).to eq("Sam Example added the brand Spec Reef Lager")

    expect(stored.call).to eq(before_read)
    expect(before_read.map(&:last).join).not_to include("Sam Example", "Ana Example", owner.email, editor.email)
  end
end
