require "rails_helper"

# Slice L1: Current Guam's Terms, Privacy and Official Rules live in site_settings (edited on the
# Legal pages screen), every legal text has a "Last updated" date, and the applicant notice gets a
# new version on the server whenever its words change, which each job application records.
RSpec.describe "Legal pages for both sites (L1)", type: :request do
  let!(:owner) do
    user = StaffUser.create!(
      clerk_user_id: "user_legal_l1_owner",
      email: "legal-l1-owner@example.test",
      full_name: "Synthetic Legal L1 Owner"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end
  let(:headers) { auth_headers(build_staff_jwt(sub: owner.clerk_user_id, fva: [ 1, 1 ])) }

  before do
    configure_test_clerk_jwks!
    SiteSetting.ensure_defaults!
  end

  describe "starting wording" do
    it "carries today's Current Guam words without the 365-day points promise" do
      setting = SiteSetting.current
      expect(setting.current_terms_markdown).to include("# Who can join", "can’t be sold or transferred", "[Official Rules](/rules)")
      expect(setting.current_privacy_markdown).to include("# What we collect", "We don’t set an age cookie", "30 days", "90 days",
                                                           "Cloudflare Turnstile", "IP address")
      expect(setting.current_official_rules_markdown).to include("NO PURCHASE NECESSARY", "Free entry by mail")
      [ setting.current_terms_markdown, setting.current_privacy_markdown, setting.current_official_rules_markdown ].each do |text|
        expect(text).not_to match(/365|points (last|expire)/i)
      end
      expect(setting.privacy_markdown).not_to include("cg_age")
    end
  end

  describe "PATCH /api/v1/admin/site_settings" do
    it "saves Current Guam's Terms, stamps only its Last updated date and audits the field name" do
      setting = SiteSetting.current
      setting.update_columns(terms_updated_at: 3.days.ago, current_terms_updated_at: 3.days.ago)
      before_terms = setting.reload.terms_updated_at
      version = setting.applicant_notice_version

      expect do
        patch "/api/v1/admin/site_settings",
              params: { current_terms_markdown: "# Points\n\nSynthetic new terms." },
              as: :json, headers: headers
      end.to change(AuditLog, :count).by(1)

      expect(response).to have_http_status(:ok)
      body = response.parsed_body.fetch("site_settings")
      expect(body["current_terms_markdown"]).to eq("# Points\n\nSynthetic new terms.")
      expect(Time.zone.parse(body["current_terms_updated_at"])).to be_within(1.minute).of(Time.current)
      expect(Time.zone.parse(body["terms_updated_at"])).to be_within(1.second).of(before_terms)
      expect(body["applicant_notice_version"]).to eq(version)
      audit = AuditLog.order(:id).last
      expect(audit.metadata_json["updated_fields"]).to eq([ "current_terms_markdown" ])
      expect(audit.metadata_json).not_to have_key("new_applicant_notice_version")
      expect(AuditLogVocabulary::FIELD_LABELS.values_at("current_terms_markdown", "current_privacy_markdown",
                                                        "current_official_rules_markdown"))
        .to eq([ "Current Guam Terms", "Current Guam Privacy", "Current Guam Official Rules" ])
    end

    it "keeps the Last updated date when the words are sent back unchanged" do
      setting = SiteSetting.current
      setting.update_columns(current_privacy_updated_at: 3.days.ago)
      stamp = setting.reload.current_privacy_updated_at

      patch "/api/v1/admin/site_settings",
            params: { current_privacy_markdown: setting.current_privacy_markdown },
            as: :json, headers: headers

      expect(response).to have_http_status(:ok)
      expect(SiteSetting.current.reload.current_privacy_updated_at).to be_within(1.second).of(stamp)
    end

    it "gives a changed applicant notice the next version on the server" do
      SiteSetting.current.update_columns(applicant_notice_version: "2026-12-v1")

      travel_to Time.utc(2027, 3, 1, 2, 0, 0) do # 2027-03-01 noon in Guam
        patch "/api/v1/admin/site_settings",
              params: { applicant_privacy_notice: "Synthetic new notice wording." },
              as: :json, headers: headers
      end

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("site_settings", "applicant_notice_version")).to eq("2027-03-v2")
      expect(SiteSetting.current.reload.applicant_privacy_notice_updated_at).to eq(Time.utc(2027, 3, 1, 2, 0, 0))
      expect(AuditLog.order(:id).last.metadata_json).to include(
        "previous_applicant_notice_version" => "2026-12-v1", "new_applicant_notice_version" => "2027-03-v2"
      )
    end

    it "never takes a version, or a Last updated date, from the request" do
      setting = SiteSetting.current
      version = setting.applicant_notice_version

      patch "/api/v1/admin/site_settings",
            params: { applicant_notice_version: "2099-01-v99", terms_updated_at: "2000-01-01T00:00:00Z",
                      responsible_drinking_notice: "21+ · Enjoy responsibly." },
            as: :json, headers: headers

      expect(response).to have_http_status(:ok)
      setting.reload
      expect(setting.applicant_notice_version).to eq(version)
      expect(setting.terms_updated_at.year).not_to eq(2000)
    end

    %w[current_terms_markdown current_privacy_markdown current_official_rules_markdown].each do |field|
      it "refuses raw HTML in #{field} and an empty #{field}" do
        patch "/api/v1/admin/site_settings", params: { field => "Hi <script>alert(1)</script>" }, as: :json, headers: headers
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["message"]).to match(/\A(Current Guam Terms|Current Guam Privacy|Official rules) has formatting pasted as code/)

        patch "/api/v1/admin/site_settings", params: { field => "  " }, as: :json, headers: headers
        expect(response).to have_http_status(:unprocessable_content)
      end

      it "refuses #{field} on the homepage endpoint" do
        patch "/api/v1/admin/homepage", params: { field => "Synthetic" }, as: :json, headers: headers
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("site_settings_column_forbidden")
      end
    end
  end

  describe "public pages" do
    it "serves Current Guam's three pages with their Last updated dates" do
      get "/api/v1/public/current_legal_pages"

      expect(response).to have_http_status(:ok)
      pages = response.parsed_body.fetch("legal_pages")
      expect(pages.keys).to eq(%w[terms privacy official_rules])
      setting = SiteSetting.current
      expect(pages["terms"]).to eq("markdown" => setting.current_terms_markdown,
                                   "updated_at" => setting.current_terms_updated_at.iso8601)
      expect(pages["official_rules"]["markdown"]).to eq(setting.current_official_rules_markdown)
    end

    it "adds the current cap only while set, without rewriting the saved Terms" do
      setting = SiteSetting.current
      expect(setting.rewards_daily_points_cap).to be_nil
      setting.update!(current_terms_markdown: "# Staff terms")
      get "/api/v1/public/current_legal_pages"
      etag = response.headers.fetch("ETag")
      expect(response.parsed_body.dig("legal_pages", "terms", "markdown")).to eq("# Staff terms")
      travel 1.minute do
        setting.update!(rewards_daily_points_cap: 1250)
        get "/api/v1/public/current_legal_pages", headers: { "If-None-Match" => etag }
        terms = response.parsed_body.dig("legal_pages", "terms")
        expect(terms.fetch("markdown")).to include("# Staff terms", "1,250 points per day", "midnight Guam time")
        expect(terms.fetch("updated_at")).to eq(Time.current.iso8601)
        expect(setting.reload.current_terms_markdown).to eq("# Staff terms")
        setting.update!(rewards_daily_points_cap: nil)
        get "/api/v1/public/current_legal_pages"
        expect(response.parsed_body.dig("legal_pages", "terms", "markdown")).to eq("# Staff terms")
      end
    end

    it "makes browsers check back every visit, and answers 304 until staff save again" do
      get "/api/v1/public/current_legal_pages"
      expect(response.headers["Cache-Control"]).to include("no-cache", "public")
      expect(response.headers["Cache-Control"]).not_to include("max-age=60")
      etag = response.headers["ETag"]
      expect(etag).to be_present

      get "/api/v1/public/current_legal_pages", headers: { "If-None-Match" => etag }
      expect(response).to have_http_status(:not_modified)

      SiteSetting.current.update!(current_terms_markdown: "# Synthetic\n\nNew terms.")
      get "/api/v1/public/current_legal_pages", headers: { "If-None-Match" => etag }
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("legal_pages", "terms", "markdown")).to eq("# Synthetic\n\nNew terms.")
    end

    it "gives the Ambros Terms and Privacy pages their Last updated dates" do
      get "/api/v1/public/site_settings"

      settings = response.parsed_body.fetch("site_settings")
      setting = SiteSetting.current
      expect(settings["terms_updated_at"]).to eq(setting.terms_updated_at.iso8601)
      expect(settings["privacy_updated_at"]).to eq(setting.privacy_updated_at.iso8601)
      expect(settings["applicant_privacy_notice_updated_at"]).to eq(setting.applicant_privacy_notice_updated_at.iso8601)
      expect(settings).not_to have_key("current_terms_markdown")
    end
  end

  describe "applications record the notice version" do
    let!(:branch) do
      Branch.create!(slug: "guam-legal-l1-spec", name: "Guam Legal L1 Spec", territory_code: "GU",
                     timezone: "Pacific/Guam", contact_email: "hr-l1@example.test", active: true)
    end
    let!(:job) do
      JobPosting.create!(branch: branch, slug: "legal-l1-clerk", title: "Synthetic Clerk", department: "Office",
                         employment_type: "full_time", location_label: "Harmon, Guam", summary: "Synthetic role.",
                         responsibilities: "Synthetic.", qualifications: "Synthetic.", status: "open", sort_order: 1)
    end

    before do
      allow(PlatformMode).to receive(:current).and_return("preview")
      StaffAlertEmail.custom_sender = ->(_payload) { }
      SiteSetting.current.update_columns(applicant_notice_version: "2026-12-v1")
    end

    after { StaffAlertEmail.custom_sender = nil }

    def post_application(**extra)
      post "/api/v1/public/jobs/#{job.slug}/applications",
           params: { applicant_full_name: "Synthetic Applicant", applicant_email: "applicant-l1@example.test",
                     applicant_phone: "+1 (671) 000-0311", consent_attested: true, answers: {}, **extra },
           as: :json
    end

    def apply!(**extra)
      post_application(**extra)
      expect(response).to have_http_status(:created)
      JobApplication.find_by!(public_reference: response.parsed_body.dig("application", "public_reference"))
    end

    it "stores the version the server holds when the application comes in, before and after an edit" do
      get "/api/v1/public/jobs/#{job.slug}"
      expect(response.parsed_body["privacy_notice_version"]).to eq("2026-12-v1")
      first = apply!(privacy_notice_version: "2026-12-v1")
      expect(first.privacy_notice_version).to eq("2026-12-v1")

      patch "/api/v1/admin/site_settings", params: { applicant_privacy_notice: "Synthetic edited notice." },
                                           as: :json, headers: headers
      new_version = SiteSetting.current.reload.applicant_notice_version
      expect(new_version).to end_with("-v2")

      get "/api/v1/public/jobs/#{job.slug}"
      expect(response.parsed_body["privacy_notice_version"]).to eq(new_version)
      expect(apply!(privacy_notice_version: new_version).privacy_notice_version).to eq(new_version)
      # The edit never rewrites what an earlier applicant agreed to.
      expect(first.reload.privacy_notice_version).to eq("2026-12-v1")
    end

    it "refuses a page that showed an older notice with 409 notice_changed, and saves nothing" do
      SiteSetting.current.update!(applicant_privacy_notice: "Synthetic newer notice.")
      current = SiteSetting.current.reload.applicant_notice_version

      expect { post_application(privacy_notice_version: "2026-12-v1") }.not_to change(JobApplication, :count)

      expect(response).to have_http_status(:conflict)
      body = response.parsed_body
      expect(body).to include("code" => "notice_changed", "privacy_notice_version" => current,
                              "applicant_privacy_notice" => "Synthetic newer notice.")
    end

    it "never stores a version the page sends, even a newer-looking one" do
      expect { post_application(privacy_notice_version: "2099-01-v99") }.not_to change(JobApplication, :count)
      expect(response).to have_http_status(:conflict)

      # A page from before the version was sent: accepted, with the server's version.
      expect(apply!.privacy_notice_version).to eq("2026-12-v1")
    end
  end

  describe SiteSetting do
    it "counts versions up from any earlier label" do
      at = Time.utc(2027, 6, 30, 15, 0, 0) # already July 1 in Guam
      expect(described_class.next_applicant_notice_version("2026-12-v1", at: at)).to eq("2027-07-v2")
      expect(described_class.next_applicant_notice_version("2027-07-v9", at: at)).to eq("2027-07-v10")
      expect(described_class.next_applicant_notice_version(nil, at: at)).to eq("2027-07-v1")
    end
  end
end
