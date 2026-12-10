require "rails_helper"

# p1.14: leadership portraits and small milestone photos go through the same open-safe rule as
# the p1.13 homepage slots (MediaAsset#open_page_safe?): writes 422, reads filtered.
RSpec.describe "Leadership profiles and milestone photos (open-safe rule)", type: :request do
  before do
    configure_test_clerk_jwks!
  end

  def staff_headers(role, branch: nil, mfa: false)
    sub = "user_lead_#{role}_#{SecureRandom.hex(4)}"
    staff = StaffUser.create!(clerk_user_id: sub, email: "#{sub}@example.test", full_name: "Synthetic #{role}",
                              mfa_verified_at: mfa ? Time.current : nil)
    LegacyStaffRoles.assign!(staff, role, branch: branch)
    auth_headers(build_staff_jwt(sub: sub, mfa: mfa))
  end

  let!(:branch) do
    Branch.create!(slug: "lead-spec-branch", name: "Lead Spec Branch", territory_code: "GU", timezone: "Pacific/Guam")
  end
  let(:marketing_headers) { staff_headers("marketing") }
  let(:super_admin_headers) { staff_headers("super_admin", mfa: true) }

  def create_media(key, **attrs)
    MediaAsset.create!(
      {
        object_key: "poc-v1/lead-spec/#{key}.jpg",
        public_url: "https://media.shimizu-technology.com/poc-v1/lead-spec/#{key}.jpg",
        alt_text: "Synthetic #{key} photo",
        license_status: "licensed",
        usage_scope: "open_corporate"
      }.merge(attrs)
    )
  end

  let!(:portrait) { create_media("portrait") }
  let(:unsafe_variants) do
    {
      "depicts_alcohol_or_tobacco" => { depicts_alcohol_or_tobacco: true, usage_scope: "archival_corporate" },
      "needs_supplier_clearance" => { needs_supplier_clearance: true },
      "shows_minors" => { shows_minors: true },
      "usage_scope gated_alcohol" => { usage_scope: "gated_alcohol" },
      "usage_scope current_guam" => { usage_scope: "current_guam" }
    }
  end

  describe "leadership profiles" do
    it "returns 403 to every role outside marketing and super_admin" do
      [
        staff_headers("hr_manager", mfa: true),
        staff_headers("branch_manager", branch: branch),
        staff_headers("rewards_ops")
      ].each do |headers|
        get "/api/v1/admin/leadership_profiles", headers: headers
        expect(response).to have_http_status(:forbidden)
        post "/api/v1/admin/leadership_profiles", params: { slug: "x", name: "X", title: "Y" }, as: :json, headers: headers
        expect(response).to have_http_status(:forbidden)
      end
      expect(LeadershipProfile.count).to eq(0)
    end

    it "lets marketing create, edit and delete a profile with an open-safe photo, served publicly" do
      post "/api/v1/admin/leadership_profiles",
           params: { slug: "leader-one", name: "Synthetic Leader One", title: "General Manager",
                     generation_label: "Third generation", photo_media_id: portrait.id, position: 1 },
           as: :json, headers: marketing_headers
      expect(response).to have_http_status(:created)
      created = response.parsed_body["leadership_profile"]
      expect(created.dig("photo", "open_page_safe")).to be(true)
      expect(AuditLog.where(action: "leadership_profile.created").last.metadata_json.to_s).not_to include("Synthetic Leader One")

      post "/api/v1/admin/leadership_profiles",
           params: { slug: "leader-two", name: "Synthetic Leader Two", title: "Branch Manager", position: 2 },
           as: :json, headers: super_admin_headers
      expect(response).to have_http_status(:created)

      get "/api/v1/public/leadership_profiles"
      profiles = response.parsed_body["leadership_profiles"]
      expect(profiles.map { |p| p["slug"] }).to eq(%w[leader-one leader-two])
      expect(profiles.first.dig("photo", "object_key")).to eq(portrait.object_key)
      expect(profiles.second["photo"]).to be_nil

      patch "/api/v1/admin/leadership_profiles/#{created['id']}", params: { active: false }, as: :json, headers: marketing_headers
      expect(response).to have_http_status(:ok)
      get "/api/v1/public/leadership_profiles"
      expect(response.parsed_body["leadership_profiles"].map { |p| p["slug"] }).to eq(%w[leader-two])

      delete "/api/v1/admin/leadership_profiles/#{created['id']}", headers: marketing_headers
      expect(response).to have_http_status(:ok)
    end

    it "returns 422 for every unsafe photo flag" do
      unsafe_variants.each do |label, attrs|
        unsafe = create_media("lead-unsafe-#{label.parameterize}", **attrs)
        post "/api/v1/admin/leadership_profiles",
             params: { slug: "unsafe-#{label.parameterize}", name: "Synthetic", title: "Title", photo_media_id: unsafe.id },
             as: :json, headers: marketing_headers
        expect(response).to have_http_status(:unprocessable_content), "expected 422 for #{label}"
      end
      expect(LeadershipProfile.count).to eq(0)
    end

    it "drops a photo at read time once it is flagged, and unrelated edits still save" do
      profile = LeadershipProfile.create!(slug: "flagged-later", name: "Synthetic", title: "Title", photo_media: portrait)
      # The attachment guard refuses this edit now; write behind it to test the read-time filter.
      portrait.update_columns(shows_minors: true)

      get "/api/v1/public/leadership_profiles"
      expect(response.parsed_body["leadership_profiles"].first["photo"]).to be_nil

      patch "/api/v1/admin/leadership_profiles/#{profile.id}", params: { title: "New title" }, as: :json, headers: marketing_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("leadership_profile", "photo", "open_page_safe")).to be(false)
    end

    it "encrypts the leader's name at rest while reads stay normal" do
      profile = LeadershipProfile.create!(slug: "encrypted-leader", name: "Synthetic Encrypted Leader", title: "Title")
      raw = ActiveRecord::Base.connection.select_value(
        "SELECT name FROM leadership_profiles WHERE id = #{profile.id.to_i}"
      )
      expect(raw).not_to include("Synthetic Encrypted Leader")
      expect(profile.reload.name).to eq("Synthetic Encrypted Leader")

      get "/api/v1/public/leadership_profiles"
      expect(response.parsed_body["leadership_profiles"].first["name"]).to eq("Synthetic Encrypted Leader")
    end

    it "serves no photo in production while the license still needs rights" do
      LeadershipProfile.create!(slug: "needs-rights", name: "Synthetic", title: "Title",
                                photo_media: create_media("needs-rights", license_status: "needs_rights"))
      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/public/leadership_profiles"
      expect(response.parsed_body["leadership_profiles"].first["photo"]).to be_nil
    end
  end

  describe "milestone photos and facts" do
    let!(:archival_plate) { create_media("plate", needs_supplier_clearance: true, usage_scope: "archival_corporate") }
    let!(:milestone) do
      HistoryMilestone.create!(year_label: "1974", era_slug: "1974-spec-stop", stop_location: "Island Hub B",
                               title: "Synthetic stop", body: "Synthetic body.", sort_order: 10, media: archival_plate)
    end

    it "saves an open-safe photo and up to three facts, and serves both publicly" do
      patch "/api/v1/admin/history_milestones/#{milestone.id}",
            params: { photo_media_id: portrait.id, facts: [ "Fact one.", " Fact two. ", "" ] },
            as: :json, headers: marketing_headers
      expect(response).to have_http_status(:ok)
      body = response.parsed_body["history_milestone"]
      expect(body["facts"]).to eq([ "Fact one.", "Fact two." ])
      expect(body.dig("photo", "open_page_safe")).to be(true)

      get "/api/v1/public/history_milestones"
      stop = response.parsed_body["history_milestones"].find { |m| m["era_slug"] == milestone.era_slug }
      expect(stop.dig("photo", "object_key")).to eq(portrait.object_key)
      expect(stop["facts"]).to eq([ "Fact one.", "Fact two." ])
      # The archival plate keeps its own (looser, preview-only) rule.
      expect(stop.dig("media", "object_key")).to eq(archival_plate.object_key)
    end

    it "returns 422 for every unsafe photo flag" do
      unsafe_variants.each do |label, attrs|
        unsafe = create_media("stop-unsafe-#{label.parameterize}", **attrs)
        patch "/api/v1/admin/history_milestones/#{milestone.id}", params: { photo_media_id: unsafe.id },
                                                                  as: :json, headers: marketing_headers
        expect(response).to have_http_status(:unprocessable_content), "expected 422 for #{label}"
      end
      expect(milestone.reload.photo_media_id).to be_nil
    end

    it "returns 422 for malformed facts and keeps the stored facts; [] clears them" do
      milestone.update!(facts: [ "Kept." ])
      [ "Typo", { "a" => "b" }, [ 1, 2 ], nil ].each do |bad|
        patch "/api/v1/admin/history_milestones/#{milestone.id}", params: { facts: bad },
                                                                  as: :json, headers: marketing_headers
        expect(response).to have_http_status(:unprocessable_content), "expected 422 for #{bad.inspect}"
        expect(milestone.reload.facts).to eq([ "Kept." ])
      end

      patch "/api/v1/admin/history_milestones/#{milestone.id}", params: { title: "No facts key" },
                                                                as: :json, headers: marketing_headers
      expect(milestone.reload.facts).to eq([ "Kept." ])

      patch "/api/v1/admin/history_milestones/#{milestone.id}", params: { facts: [] },
                                                                as: :json, headers: marketing_headers
      expect(response).to have_http_status(:ok)
      expect(milestone.reload.facts).to eq([])
    end

    it "returns 422 for more than three facts or an overlong fact" do
      patch "/api/v1/admin/history_milestones/#{milestone.id}", params: { facts: %w[a b c d] },
                                                                as: :json, headers: marketing_headers
      expect(response).to have_http_status(:unprocessable_content)
      patch "/api/v1/admin/history_milestones/#{milestone.id}", params: { facts: [ "x" * 241 ] },
                                                                as: :json, headers: marketing_headers
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "drops a flagged photo at read time and keeps unrelated edits working" do
      milestone.update!(photo_media: portrait)
      # The attachment guard refuses this edit now; write behind it to test the read-time filter.
      portrait.update_columns(needs_supplier_clearance: true)

      get "/api/v1/public/history_milestones"
      expect(response.parsed_body["history_milestones"].find { |m| m["era_slug"] == milestone.era_slug }["photo"]).to be_nil

      patch "/api/v1/admin/history_milestones/#{milestone.id}", params: { title: "Renamed stop" }, as: :json, headers: marketing_headers
      expect(response).to have_http_status(:ok)
    end
  end
end
