require "rails_helper"

# Journey J2.6 (spec Phase 2) as a request spec: an Owner copies "Current Guam marketing" into a
# custom role without the Rewards side (shop catalog, QR batches, redemptions, member emails), invites a test
# staff member with it, and that person sees only Current Guam events and promotions plus the
# shared media library. Ambros, HR, Rewards and staff endpoints answer 403; the Person screen
# describes the access in plain words; the audit log shows the role and assignment changes.
RSpec.describe "J2.6 configurable roles journey", type: :request do
  let!(:owner) { staff_with_roles!("owner") }
  let(:owner_headers) { staff_headers(owner).merge("Content-Type" => "application/json") }
  let!(:ambros_event) do
    CuratedEvent.create!(slug: "j26-ambros", title: "Ambros gala", site_scope: "ambros", timezone: "Pacific/Guam",
                         starts_at: 5.days.from_now, summary: "Synthetic", source_kind: "curated")
  end
  let!(:current_event) do
    CuratedEvent.create!(slug: "j26-current", title: "Current night", site_scope: "current", timezone: "Pacific/Guam",
                         starts_at: 5.days.from_now, summary: "Synthetic", source_kind: "curated")
  end

  before { configure_test_clerk_jwks! }

  it "follows the checklist exactly and leaks no screen" do
    # 1. Copy "Current Guam marketing" into a custom role without the Rewards side.
    source = StaffRoleDefaults.role!("current-guam-marketing")
    post "/api/v1/admin/staff_roles", params: { copy_from_role_id: source.id, name: "CG events team" }.to_json, headers: owner_headers
    expect(response).to have_http_status(:created)
    role = response.parsed_body["staff_role"]
    removed = %w[current.rewards_catalog current.qr_batches current.redemptions current.campaigns current.campaign_approvals]
    trimmed = role["permissions"].except(*removed)
    patch "/api/v1/admin/staff_roles/#{role['id']}", params: { permissions: trimmed }.to_json, headers: owner_headers
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body.dig("staff_role", "permissions"))
      .to eq("current.events" => "manage", "current.promotions" => "manage", "media.assets" => "manage", "media.rights" => "manage")

    # 2. Invite a test staff member with it.
    post "/api/v1/admin/staff_users",
         params: { email: "j26-member@example.test", full_name: "Synthetic J26 Member",
                   role_assignments: [ { role_id: role["id"] } ] }.to_json,
         headers: owner_headers
    expect(response).to have_http_status(:created)
    member_id = response.parsed_body.dig("staff_user", "id")

    # 3. On phone 2, the person signs in (invite bound by verified email) without two-step.
    member_headers = auth_headers(build_staff_jwt(sub: "user_j26_member", email: "j26-member@example.test", email_verified: true))
    get "/api/v1/admin/me", headers: member_headers
    expect(response).to have_http_status(:ok)
    me = response.parsed_body
    # media: the role keeps media.assets, so the Photos screen opens (slice M2).
    expect(me["permitted_sections"]).to eq(%w[dashboard events this_week promotions media])
    expect(me["permissions"].keys).to contain_exactly("current.events", "current.promotions", "media.assets", "media.rights")
    expect(me["mfa_required"]).to be(false)

    # Only Current Guam events appear in the events screen; the media library is still there.
    get "/api/v1/admin/curated_events", headers: member_headers
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body["curated_events"].map { |e| e["slug"] }).to include("j26-current")
    expect(response.parsed_body["curated_events"].map { |e| e["slug"] }).not_to include("j26-ambros")
    get "/api/v1/admin/media_assets", headers: member_headers
    expect(response).to have_http_status(:ok)

    # 4. Direct calls to Ambros, HR, Rewards and staff endpoints answer 403.
    %w[
      /api/v1/admin/brands /api/v1/admin/brand_categories /api/v1/admin/history_milestones /api/v1/admin/homepage
      /api/v1/admin/community_initiatives /api/v1/admin/contact_desks /api/v1/admin/leadership_profiles
      /api/v1/admin/announcements /api/v1/admin/branches /api/v1/admin/inquiries /api/v1/admin/job_postings
      /api/v1/admin/job_applications /api/v1/admin/application_form_templates /api/v1/admin/reward_qr_batches
      /api/v1/admin/site_settings /api/v1/admin/audit_logs /api/v1/admin/staff_users /api/v1/admin/staff_roles
      /api/v1/admin/staff_security_settings /api/v1/admin/email_campaigns
    ].each do |path|
      get path, headers: member_headers
      expect(response).to have_http_status(:forbidden), "#{path} answered #{response.status}"
    end
    patch "/api/v1/admin/curated_events/#{ambros_event.id}", params: { title: "Nope" }.to_json,
                                                              headers: member_headers.merge("Content-Type" => "application/json")
    expect(response).to have_http_status(:forbidden)

    # 5. Back as Owner: the Person screen describes the access in plain words.
    get "/api/v1/admin/staff_users", headers: owner_headers
    person = response.parsed_body["staff_users"].find { |u| u["id"] == member_id }
    expect(person["roles"].map { |r| r["role_name"] }).to eq([ "CG events team" ])
    sentences = person.dig("access_summary", "sentences")
    expect(sentences).to include("Can edit Current Guam events, Current Guam promotions, the media library and photo clearance for the live site.")
    expect(sentences.last).to start_with("Can't see the Ambros site, HR, inquiries, Rewards pickup, admin settings")
    expect(sentences.join(" ")).not_to include("Rewards shop")

    # The audit log shows the role and assignment changes.
    get "/api/v1/admin/audit_logs", headers: owner_headers
    actions = response.parsed_body["audit_logs"].map { |l| l["action"] }
    expect(actions).to include("staff_role.created", "staff_role.updated", "staff.invited")
    role_update = response.parsed_body["audit_logs"].find { |l| l["action"] == "staff_role.updated" }
    expect(role_update.dig("metadata_json", "permissions_removed").keys)
      .to match_array(removed)

    # 6. Changing your own Owner assignment is refused.
    patch "/api/v1/admin/staff_users/#{owner.id}", params: { role_assignments: [ { role_id: role["id"] } ] }.to_json, headers: owner_headers
    expect(response).to have_http_status(:forbidden)
    expect(response.parsed_body["code"]).to eq("cannot_change_own_access")
    expect(owner.reload.active_owner?).to be(true)
  end
end
