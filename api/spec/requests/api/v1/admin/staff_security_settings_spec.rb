require "rails_helper"

# The Owner's "Require two-step sign-in" switch (staff_security_settings). Off by default: nobody
# is asked for two-step sign-in. On: the spec §3a rule applies unchanged (Owner, or any assignment
# granting a sensitive permission after scope). Every MFA answer in the admin follows the switch.
RSpec.describe "Admin staff security settings", type: :request do
  let!(:guam) { Branch.create!(slug: "sec-guam", name: "Sec Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:owner) { staff_with_roles!("owner") }
  let!(:hr) { staff_with_roles!("hr") }
  let!(:read_only) { staff_with_roles!("read-only") }

  before { configure_test_clerk_jwks! }

  def json_headers(headers)
    headers.merge("Content-Type" => "application/json", "Accept" => "application/json")
  end

  def no_mfa(user)
    staff_headers(user, mfa: false)
  end

  describe "the gate on every admin request" do
    it "lets an Owner and HR in without a two-step claim while the switch is off (the default)" do
      expect(StaffSecuritySetting.require_staff_mfa?).to be(false)

      [ "/api/v1/admin/me", "/api/v1/admin/staff_users", "/api/v1/admin/staff_roles", "/api/v1/admin/audit_logs" ].each do |path|
        get path, headers: no_mfa(owner)
        expect(response).to have_http_status(:ok), "Owner #{path}: #{response.status}"
      end
      [ "/api/v1/admin/me", "/api/v1/admin/job_applications" ].each do |path|
        get path, headers: no_mfa(hr)
        expect(response).to have_http_status(:ok), "HR #{path}: #{response.status}"
      end
    end

    it "answers 403 staff_mfa_required to the same people once the switch is on" do
      require_staff_mfa!

      [ "/api/v1/admin/me", "/api/v1/admin/staff_users" ].each do |path|
        get path, headers: no_mfa(owner)
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      end
      [ "/api/v1/admin/me", "/api/v1/admin/job_applications" ].each do |path|
        get path, headers: no_mfa(hr)
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      end

      get "/api/v1/admin/job_applications", headers: staff_headers(hr, mfa: true)
      expect(response).to have_http_status(:ok)
    end

    it "never asks people without sensitive access, switch on or off" do
      [ false, true ].each do |enabled|
        require_staff_mfa!(enabled)
        get "/api/v1/admin/me", headers: no_mfa(read_only)
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["mfa_required"]).to be(false)
        get "/api/v1/admin/brands", headers: no_mfa(read_only)
        expect(response).to have_http_status(:ok)
      end
    end
  end

  describe "every MFA answer follows the switch" do
    it "reports mfa_required on /admin/me" do
      get "/api/v1/admin/me", headers: staff_headers(owner)
      expect(response.parsed_body["mfa_required"]).to be(false)
      expect(response.parsed_body.dig("staff_user", "mfa_required")).to be(false)

      require_staff_mfa!
      get "/api/v1/admin/me", headers: staff_headers(hr)
      expect(response.parsed_body["mfa_required"]).to be(true)
      expect(response.parsed_body.dig("staff_user", "mfa_required")).to be(true)
    end

    it "reports mfa_required in Preview as role" do
      hr_role = StaffRoleDefaults.role!("hr")
      get "/api/v1/admin/staff_roles/#{hr_role.id}/preview", headers: staff_headers(owner)
      expect(response).to have_http_status(:ok)
      preview = response.parsed_body["preview"]
      expect(preview["mfa_required"]).to be(false)
      expect(preview.dig("access_summary", "mfa_required")).to be(false)
      expect(preview.dig("access_summary", "mfa_note")).to eq(StaffAccessSummary::MFA_OFF_NOTE)

      require_staff_mfa!
      get "/api/v1/admin/staff_roles/#{hr_role.id}/preview", headers: staff_headers(owner)
      preview = response.parsed_body["preview"]
      expect(preview["mfa_required"]).to be(true)
      expect(preview.dig("access_summary", "mfa_note")).to eq(StaffAccessSummary::MFA_REQUIRED_NOTE)
    end

    it "reports it per person on the staff list, with the summary sentence saying when it's turned off" do
      get "/api/v1/admin/staff_users", headers: staff_headers(owner)
      rows = response.parsed_body["staff_users"].index_by { |u| u["id"] }
      expect(rows.values.map { |u| u["mfa_required"] }.uniq).to eq([ false ])
      expect(rows[owner.id].dig("access_summary", "mfa_note")).to eq(StaffAccessSummary::MFA_OFF_NOTE)
      expect(rows[hr.id].dig("access_summary", "mfa_note")).to eq(StaffAccessSummary::MFA_OFF_NOTE)
      expect(rows[read_only.id].dig("access_summary", "mfa_note")).to be_nil
      expect(response.parsed_body.dig("staff_security", "require_staff_mfa")).to be(false)

      require_staff_mfa!
      get "/api/v1/admin/staff_users", headers: staff_headers(owner)
      rows = response.parsed_body["staff_users"].index_by { |u| u["id"] }
      expect(rows[owner.id]["mfa_required"]).to be(true)
      expect(rows[hr.id]["mfa_required"]).to be(true)
      expect(rows[read_only.id]["mfa_required"]).to be(false)
      expect(rows[hr.id].dig("access_summary", "mfa_note")).to eq(StaffAccessSummary::MFA_REQUIRED_NOTE)
      expect(rows[read_only.id].dig("access_summary", "mfa_note")).to be_nil
    end

    it "tells the Roles screen whether the switch is on" do
      get "/api/v1/admin/staff_roles", headers: staff_headers(owner)
      expect(response.parsed_body.dig("staff_security", "require_staff_mfa")).to be(false)
      require_staff_mfa!
      get "/api/v1/admin/staff_roles", headers: staff_headers(owner)
      expect(response.parsed_body.dig("staff_security", "require_staff_mfa")).to be(true)
    end

    it "reads the switch once per request, however many people the staff list has" do
      5.times { staff_with_roles!("hr") }
      reads = 0
      # Count only this thread's queries for the setting itself: not Active Record's SCHEMA
      # lookups (run again whenever another spec, such as a migration spec, reset the column
      # information) and not queries from any other thread.
      request_thread = Thread.current
      counter = lambda do |*, payload|
        next unless Thread.current == request_thread
        next if payload[:name] == "SCHEMA"

        reads += 1 if payload[:sql].include?("staff_security_settings")
      end
      ActiveSupport::Notifications.subscribed(counter, "sql.active_record") do
        get "/api/v1/admin/staff_users", headers: staff_headers(owner)
      end
      expect(response).to have_http_status(:ok)
      # One read for the gate and every row's answer, one for the switch panel's payload.
      expect(reads).to eq(2)
    end

    it "treats a missing settings row as off" do
      StaffSecuritySetting.delete_all
      get "/api/v1/admin/me", headers: no_mfa(owner)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["mfa_required"]).to be(false)
      get "/api/v1/admin/staff_security_settings", headers: staff_headers(owner)
      expect(response.parsed_body.dig("staff_security_settings", "require_staff_mfa")).to be(false)
      expect(StaffSecuritySetting.count).to eq(0)
    end
  end

  describe "GET and PATCH /admin/staff_security_settings" do
    let(:path) { "/api/v1/admin/staff_security_settings" }

    it "shows the switch, who changed it last and the sensitive permissions it covers" do
      get path, headers: staff_headers(owner)
      expect(response).to have_http_status(:ok)
      body = response.parsed_body["staff_security_settings"]
      expect(body["require_staff_mfa"]).to be(false)
      expect(body["updated_by"]).to be_nil
      expect(body["sensitive_permissions"].map { |p| p["key"] }).to eq(StaffPermissionCatalog.sensitive_keys)
    end

    it "lets an Owner turn it on and off, under the Owner lock, auditing before and after" do
      expect(StaffAccessAdmin).to receive(:as_owner).twice.and_call_original
      expect(StaffAccessAdmin).to receive(:lock!).at_least(:twice).and_call_original

      patch path, params: { require_staff_mfa: true }.to_json, headers: json_headers(staff_headers(owner))
      expect(response).to have_http_status(:ok)
      body = response.parsed_body["staff_security_settings"]
      expect(body["require_staff_mfa"]).to be(true)
      expect(body.dig("updated_by", "id")).to eq(owner.id)
      expect(body["updated_at"]).to be_present
      expect(StaffSecuritySetting.require_staff_mfa?).to be(true)

      entry = AuditLog.where(action: "staff_security.mfa_requirement_changed").order(:id).last
      expect(entry.actor_staff_user_id).to eq(owner.id)
      expect(entry.target_type).to eq("StaffSecuritySetting")
      expect(entry.metadata_json).to eq("require_staff_mfa_before" => false, "require_staff_mfa_after" => true)

      patch path, params: { require_staff_mfa: false }.to_json, headers: json_headers(staff_headers(owner, mfa: true))
      expect(response).to have_http_status(:ok)
      expect(StaffSecuritySetting.require_staff_mfa?).to be(false)
      entry = AuditLog.where(action: "staff_security.mfa_requirement_changed").order(:id).last
      expect(entry.metadata_json).to eq("require_staff_mfa_before" => true, "require_staff_mfa_after" => false)
    end

    it "refuses anything but true or false" do
      [ "yes", nil, 1, "true" ].each do |value|
        patch path, params: { require_staff_mfa: value }.to_json, headers: json_headers(staff_headers(owner))
        expect(response).to have_http_status(:unprocessable_content), value.inspect
        expect(response.parsed_body["code"]).to eq("require_staff_mfa_invalid")
      end
      expect(StaffSecuritySetting.require_staff_mfa?).to be(false)
      expect(AuditLog.where(action: "staff_security.mfa_requirement_changed")).to be_empty
    end

    it "answers 403 owner_required to anyone who isn't an Owner, whatever they hold" do
      everything_else = custom_role!("Everything but Owner", StaffPermissionCatalog.all.to_h { |p| [ p.key, p.levels.last ] })
      [ staff_with_roles!(everything_else), read_only, hr ].each do |user|
        get path, headers: staff_headers(user)
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("owner_required")

        patch path, params: { require_staff_mfa: true }.to_json, headers: json_headers(staff_headers(user))
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("owner_required")
      end
      expect(StaffSecuritySetting.require_staff_mfa?).to be(false)
      expect(AuditLog.where(action: "staff_security.mfa_requirement_changed")).to be_empty
    end

    it "keeps the staff list and roles payloads free of the switch panel for non-Owners" do
      get "/api/v1/admin/staff_users", headers: staff_headers(hr)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body).not_to have_key("staff_security")
    end
  end
end
