require "rails_helper"

# p1.14 "Who to contact for what" desks (spec §2 item 11a, §3 `contact_desks`).
# Phone numbers below are fictional (NANP exchange 000 is never assigned).
RSpec.describe "Contact desks API", type: :request do
  before do
    configure_test_clerk_jwks!
    # Start from no desks (db:seed adds synthetic fixture desks to the shared test DB).
    ContactDesk.delete_all
  end

  let!(:guam) do
    Branch.create!(slug: "guam-desk-spec", name: "Guam Desk Spec", territory_code: "GU", timezone: "Pacific/Guam",
                   phone: "+1 (671) 000-1949", sort_order: 1, active: true)
  end
  let!(:saipan) do
    Branch.create!(slug: "saipan-desk-spec", name: "Saipan Desk Spec", territory_code: "MP", timezone: "Pacific/Saipan",
                   phone: "+1 (670) 000-1974", sort_order: 2, active: true)
  end
  let!(:closed_branch) do
    Branch.create!(slug: "closed-desk-spec", name: "Closed Desk Spec", territory_code: "PW", timezone: "Pacific/Palau",
                   sort_order: 3, active: false)
  end

  before do
    { "beer" => true, "wine" => true, "liquor" => true, "tobacco" => true, "non-alcoholic" => false }.each_with_index do |(slug, regulated), idx|
      BrandCategory.find_or_create_by!(slug: slug) do |category|
        category.name = "Synthetic #{slug}"
        category.regulated_category = regulated
        category.sort_order = idx
      end
    end
  end

  let!(:beer_desk) do
    ContactDesk.create!(slug: "beer-wine-spec", name: "Beer & Wine", branch: guam,
                        brand_category_slugs: %w[beer wine liquor], phone: "+1 671 000 0101",
                        whatsapp_e164: "+16710000101", hours_text: "Mon–Fri 8–5", position: 1,
                        is_demo_placeholder: true)
  end
  let!(:juice_desk) do
    ContactDesk.create!(slug: "juice-spec", name: "Juice & Non-Alcoholic", branch: guam,
                        brand_category_slugs: %w[non-alcoholic], email: "juice-desk@example.test", position: 2)
  end
  let!(:saipan_desk) do
    ContactDesk.create!(slug: "saipan-general-spec", name: "MarPac general desk", branch: saipan,
                        uses_main_line: true, position: 1)
  end
  let!(:hidden_desk) do
    ContactDesk.create!(slug: "hidden-spec", name: "Hidden desk", branch: guam, active: false, position: 3,
                        email: "hidden@example.test")
  end
  let!(:closed_branch_desk) do
    ContactDesk.create!(slug: "closed-branch-spec", name: "Closed branch desk", branch: closed_branch,
                        email: "closed@example.test")
  end

  def staff_headers(role, branch: nil, mfa: false)
    sub = "user_desk_#{role}_#{SecureRandom.hex(4)}"
    staff = StaffUser.create!(clerk_user_id: sub, email: "#{sub}@example.test", full_name: "Synthetic #{role}",
                              mfa_verified_at: mfa ? Time.current : nil)
    staff.staff_role_assignments.create!(role: role, branch: branch)
    auth_headers(build_staff_jwt(sub: sub, mfa: mfa))
  end

  let(:super_admin_headers) { staff_headers("super_admin", mfa: true) }
  let(:marketing_headers) { staff_headers("marketing") }
  let(:saipan_manager_headers) { staff_headers("branch_manager", branch: saipan) }

  def desk_payload(overrides = {})
    { slug: "new-desk-#{SecureRandom.hex(3)}", name: "New desk", branch_id: guam.id, email: "desk@example.test" }
      .merge(overrides)
  end

  describe "public directory" do
    it "lists active desks on active branches in branch then position order, with only the channels that are set" do
      get "/api/v1/public/contact_desks"
      expect(response).to have_http_status(:ok)
      desks = response.parsed_body["contact_desks"]
      expect(desks.map { |desk| desk["slug"] }).to eq(%w[beer-wine-spec juice-spec saipan-general-spec])

      beer = desks.first
      expect(beer).to include(
        "name" => "Beer & Wine",
        "phone" => "+1 671 000 0101",
        "whatsapp_e164" => "+16710000101",
        "email" => nil,
        "main_line_phone" => nil,
        "is_demo_placeholder" => true,
        "brand_category_slugs" => %w[beer wine liquor]
      )
      expect(beer["branch"]).to include("slug" => "guam-desk-spec")
      # Desks are text only: no media of any kind in the payload, and no 21+ flag (spec v8 §4.0).
      expect(beer.keys.grep(/media|photo|image|logo/)).to be_empty
      expect(beer).not_to have_key("age_restricted")

      juice = desks.second
      expect(juice).to include("phone" => nil, "email" => "juice-desk@example.test")

      saipan_general = desks.third
      expect(saipan_general["main_line_phone"]).to eq("+1 (670) 000-1974")
    end

    it "never serves demo placeholder desks in production mode" do
      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/public/contact_desks"
      expect(response.parsed_body["contact_desks"].map { |desk| desk["slug"] }).not_to include("beer-wine-spec")
    end
  end

  describe "role table (403 outside it)" do
    %w[hr_manager rewards_ops].each do |role|
      it "returns 403 for #{role} on every action" do
        headers = staff_headers(role, mfa: role == "hr_manager")
        get "/api/v1/admin/contact_desks", headers: headers
        expect(response).to have_http_status(:forbidden)
        post "/api/v1/admin/contact_desks", params: desk_payload, as: :json, headers: headers
        expect(response).to have_http_status(:forbidden)
        patch "/api/v1/admin/contact_desks/#{juice_desk.id}", params: { name: "Changed" }, as: :json, headers: headers
        expect(response).to have_http_status(:forbidden)
        delete "/api/v1/admin/contact_desks/#{juice_desk.id}", headers: headers
        expect(response).to have_http_status(:forbidden)
        expect(juice_desk.reload.name).to eq("Juice & Non-Alcoholic")
      end
    end

    it "also returns 403 to a branch-scoped hr_manager" do
      get "/api/v1/admin/contact_desks", headers: staff_headers("hr_manager", branch: saipan, mfa: true)
      expect(response).to have_http_status(:forbidden)
    end

    it "requires authentication" do
      get "/api/v1/admin/contact_desks"
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "marketing and super_admin" do
    it "lets marketing create, update and delete a desk on any branch, with an audit log that holds no names" do
      post "/api/v1/admin/contact_desks",
           params: desk_payload(branch_id: saipan.id, display_contact_name: "Synthetic Person", brand_category_slugs: []),
           as: :json, headers: marketing_headers
      expect(response).to have_http_status(:created)
      created = response.parsed_body["contact_desk"]
      expect(created["display_contact_name"]).to eq("Synthetic Person")
      expect(created["brand_category_slugs"]).to eq([])

      log = AuditLog.where(action: "contact_desk.created").last
      expect(log.metadata_json.to_s).not_to include("Synthetic Person")

      patch "/api/v1/admin/contact_desks/#{created['id']}", params: { branch_id: guam.id, active: false },
                                                           as: :json, headers: marketing_headers
      expect(response).to have_http_status(:ok)
      expect(ContactDesk.find(created["id"]).branch_id).to eq(guam.id)

      delete "/api/v1/admin/contact_desks/#{created['id']}", headers: marketing_headers
      expect(response).to have_http_status(:ok)
      expect(ContactDesk.exists?(created["id"])).to be(false)
    end

    it "lets super_admin list every desk with every branch as an option" do
      get "/api/v1/admin/contact_desks", headers: super_admin_headers
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body["contact_desks"].size).to eq(5)
      expect(body["branches"].map { |b| b["slug"] }).to include("guam-desk-spec", "saipan-desk-spec")
      expect(body["brand_categories"].map { |c| c["slug"] }).not_to include("tobacco")
      expect(body["can_manage_all_branches"]).to be(true)
    end

    {
      "a malformed WhatsApp number" => { whatsapp_e164: "671-000-0101" },
      "a phone without a country code" => { phone: "671 000 0101" },
      "a personal mailbox" => { email: "someone@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}" },
      "an unknown division" => { brand_category_slugs: %w[not-a-division] },
      "the tobacco division" => { brand_category_slugs: %w[tobacco] },
      "a missing branch" => { branch_id: nil }
    }.each do |label, overrides|
      it "returns 422 for #{label}" do
        post "/api/v1/admin/contact_desks", params: desk_payload(overrides), as: :json, headers: marketing_headers
        expect(response).to have_http_status(:unprocessable_content)
      end
    end
  end

  describe "branch_manager (own branch only)" do
    it "lists only its own branch's desks and branch options" do
      get "/api/v1/admin/contact_desks", headers: saipan_manager_headers
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body["contact_desks"].map { |desk| desk["slug"] }).to eq(%w[saipan-general-spec])
      expect(body["branches"].map { |b| b["slug"] }).to eq(%w[saipan-desk-spec])
      expect(body["can_manage_all_branches"]).to be(false)
    end

    it "creates and edits desks on its own branch" do
      post "/api/v1/admin/contact_desks", params: desk_payload(branch_id: saipan.id), as: :json, headers: saipan_manager_headers
      expect(response).to have_http_status(:created)

      patch "/api/v1/admin/contact_desks/#{saipan_desk.id}", params: { hours_text: "Mon–Sat 7–4" },
                                                             as: :json, headers: saipan_manager_headers
      expect(response).to have_http_status(:ok)
      expect(saipan_desk.reload.hours_text).to eq("Mon–Sat 7–4")
    end

    it "returns 404 when the desk was deleted before the edit or delete locks it" do
      allow_any_instance_of(ContactDesk).to receive(:lock!).and_raise(ActiveRecord::RecordNotFound)
      patch "/api/v1/admin/contact_desks/#{saipan_desk.id}", params: { hours_text: "x" },
                                                             as: :json, headers: saipan_manager_headers
      expect(response).to have_http_status(:not_found)
      delete "/api/v1/admin/contact_desks/#{saipan_desk.id}", headers: saipan_manager_headers
      expect(response).to have_http_status(:not_found)
    end

    it "cannot create, edit, move or delete another branch's desks" do
      post "/api/v1/admin/contact_desks", params: desk_payload(branch_id: guam.id), as: :json, headers: saipan_manager_headers
      expect(response).to have_http_status(:forbidden)

      patch "/api/v1/admin/contact_desks/#{beer_desk.id}", params: { name: "Hijacked" }, as: :json, headers: saipan_manager_headers
      expect(response).to have_http_status(:forbidden)
      expect(beer_desk.reload.name).to eq("Beer & Wine")

      patch "/api/v1/admin/contact_desks/#{saipan_desk.id}", params: { branch_id: guam.id }, as: :json, headers: saipan_manager_headers
      expect(response).to have_http_status(:forbidden)
      expect(saipan_desk.reload.branch_id).to eq(saipan.id)

      delete "/api/v1/admin/contact_desks/#{beer_desk.id}", headers: saipan_manager_headers
      expect(response).to have_http_status(:forbidden)
      expect(ContactDesk.exists?(beer_desk.id)).to be(true)
    end
  end

  it "shows the leadership and contact desk sections only to the roles in the table" do
    get "/api/v1/admin/me", headers: saipan_manager_headers
    sections = response.parsed_body["permitted_sections"]
    expect(sections).to include("contact_desks")
    expect(sections).not_to include("leadership")

    get "/api/v1/admin/me", headers: marketing_headers
    expect(response.parsed_body["permitted_sections"]).to include("contact_desks", "leadership")
  end
end
