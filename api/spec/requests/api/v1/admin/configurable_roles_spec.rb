require "rails_helper"

# Spec §3a over HTTP: Owner-only role and staff endpoints, every refusal, audit contents, MFA,
# Preview as role, /admin/me scopes and the inquiry assignee lookup.
RSpec.describe "Admin configurable staff roles", type: :request do
  let!(:guam) { Branch.create!(slug: "roles-guam", name: "Roles Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "roles-saipan", name: "Roles Saipan", territory_code: "MP", timezone: "Pacific/Guam") }
  let!(:store) { PickupStore.create!(slug: "roles-store", name: "Roles Store", village: "Tamuning") }
  let!(:owner) { staff_with_roles!("owner") }
  let(:owner_headers) { staff_headers(owner) }

  before { configure_test_clerk_jwks! }

  def json_headers(headers)
    headers.merge("Content-Type" => "application/json", "Accept" => "application/json")
  end

  def role_payload(role)
    get "/api/v1/admin/staff_roles", headers: owner_headers
    response.parsed_body["staff_roles"].find { |r| r["id"] == role.id }
  end

  describe "Owner-only endpoints (fixed in code)" do
    it "403s staff and role endpoints for anyone who isn't an Owner, whatever they hold" do
      everything_else = custom_role!("Everything but Owner", StaffPermissionCatalog.all.to_h { |p| [ p.key, p.levels.last ] })
      [ staff_with_roles!(everything_else), staff_with_roles!("read-only"), staff_with_roles!("hr") ].each do |user|
        headers = staff_headers(user)
        role = StaffRoleDefaults.role!("read-only")
        requests = [
          [ :get, "/api/v1/admin/staff_users", nil ],
          [ :post, "/api/v1/admin/staff_users", { email: "x@example.test", full_name: "X", role_assignments: [ { role_slug: "hr" } ] } ],
          [ :patch, "/api/v1/admin/staff_users/#{owner.id}", { role_assignments: [ { role_slug: "hr" } ] } ],
          [ :post, "/api/v1/admin/staff_users/#{owner.id}/deactivate", nil ],
          [ :post, "/api/v1/admin/staff_users/#{owner.id}/reactivate", nil ],
          [ :post, "/api/v1/admin/staff_users/#{owner.id}/resend_invite", nil ],
          [ :get, "/api/v1/admin/staff_roles", nil ],
          [ :post, "/api/v1/admin/staff_roles", { name: "Sneaky", permissions: {} } ],
          [ :patch, "/api/v1/admin/staff_roles/#{role.id}", { name: "Renamed" } ],
          [ :post, "/api/v1/admin/staff_roles/#{role.id}/reset", nil ],
          [ :delete, "/api/v1/admin/staff_roles/#{role.id}", nil ],
          [ :get, "/api/v1/admin/staff_roles/#{role.id}/preview", nil ],
          [ :get, "/api/v1/admin/staff_security_settings", nil ],
          [ :patch, "/api/v1/admin/staff_security_settings", { require_staff_mfa: true } ]
        ]
        requests.each do |method, path, params|
          send(method, path, params: params&.to_json, headers: json_headers(headers))
          expect(response).to have_http_status(:forbidden), "#{method} #{path} for #{user.primary_role}: #{response.status}"
          expect(response.parsed_body["code"]).to eq("owner_required")
        end
      end
      expect(owner.reload.active_owner?).to be(true)
    end
  end

  describe "roles" do
    it "lists roles by area with allowed levels and who holds each role" do
      holder = staff_with_roles!([ "hr", { branch: guam } ])
      get "/api/v1/admin/staff_roles", headers: owner_headers
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body["staff_roles"].map { |r| r["slug"] }).to include(*StaffRoleDefaults.slugs)
      expect(body.dig("catalog", "permissions").find { |p| p["key"] == "pickup.fulfill" }["levels"]).to eq([ "manage" ])
      expect(body.dig("catalog", "permissions").find { |p| p["key"] == "admin.audit_logs" }["levels"]).to eq([ "view" ])
      hr = body["staff_roles"].find { |r| r["slug"] == "hr" }
      expect(hr["holders"]).to include(hash_including("staff_user_id" => holder.id, "scope" => "branch", "branch_name" => "Roles Guam"))
      expect(hr["default_permissions"]).to eq(hr["permissions"])
    end

    it "creates a custom role with a custom-<id> slug, or copies one, and audits it without a name key" do
      post "/api/v1/admin/staff_roles",
           params: { name: "Events only", permissions: { "current.events" => "manage", "media.assets" => "view" } }.to_json,
           headers: json_headers(owner_headers)
      expect(response).to have_http_status(:created)
      created = response.parsed_body["staff_role"]
      expect(created["slug"]).to eq("custom-#{created['id']}")
      expect(created["built_in"]).to be(false)
      expect(created["permissions"]).to eq("current.events" => "manage", "media.assets" => "view")

      audit = AuditLog.where(action: "staff_role.created").order(:id).last
      expect(audit.actor_role).to eq("owner")
      expect(audit.metadata_json).to include("role_slug" => created["slug"], "role_label" => "Events only", "staff_affected" => 0)
      expect(audit.metadata_json["permissions_added"]).to eq("current.events" => "manage", "media.assets" => "view")
      expect(audit.metadata_json.keys).not_to include("name")

      source = StaffRoleDefaults.role!("current-guam-marketing")
      post "/api/v1/admin/staff_roles", params: { copy_from_role_id: source.id }.to_json, headers: json_headers(owner_headers)
      expect(response).to have_http_status(:created)
      copy = response.parsed_body["staff_role"]
      expect(copy["name"]).to eq("Copy of Current Guam marketing")
      post "/api/v1/admin/staff_roles", params: { copy_from_role_id: source.id }.to_json, headers: json_headers(owner_headers)
      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("staff_role", "name")).to eq("Copy of Current Guam marketing (2)")
      expect(copy["permissions"]).to eq(source.permission_levels)
      expect(AuditLog.where(action: "staff_role.created").order(:id).last.metadata_json["copied_from_role_slug"]).to eq("current-guam-marketing")

      # A long name cut mid-word at a space: the trimmed prefix is found again, so the next copy gets (2).
      long_source = custom_role!("#{'A' * 63} B", { "inquiries" => "view" })
      2.times do |i|
        post "/api/v1/admin/staff_roles", params: { copy_from_role_id: long_source.id }.to_json, headers: json_headers(owner_headers)
        expect(response).to have_http_status(:created), response.body
        expected = "Copy of #{'A' * 63}"
        expect(response.parsed_body.dig("staff_role", "name")).to eq(i.zero? ? expected : "#{expected} (2)")
      end
    end

    it "edits a built-in under a row lock, audits the diff and staff affected, and resets it to default" do
      role = StaffRoleDefaults.role!("inquiries-desk")
      staff_with_roles!("inquiries-desk")
      staff_with_roles!([ "inquiries-desk", { branch: guam } ], [ "inquiries-desk", { branch: saipan } ])
      expect(StaffRole).to receive(:lock).at_least(:once).and_call_original # the role row is locked for each edit

      patch "/api/v1/admin/staff_roles/#{role.id}",
            params: { name: "Front desk", permissions: { "inquiries" => "view", "media.assets" => "view" } }.to_json,
            headers: json_headers(owner_headers)
      expect(response).to have_http_status(:ok)
      updated = AuditLog.where(action: "staff_role.updated").order(:id).last
      expect(updated.metadata_json).to include(
        "role_slug" => "inquiries-desk", "role_label" => "Front desk", "staff_affected" => 2,
        "permissions_added" => { "media.assets" => "view" },
        "permissions_changed" => { "inquiries" => { "from" => "manage", "to" => "view" } },
        "permissions_before" => { "inquiries" => "manage" }
      )

      post "/api/v1/admin/staff_roles/#{role.id}/reset", headers: owner_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("staff_role", "name")).to eq("Inquiries desk")
      expect(response.parsed_body.dig("staff_role", "permissions")).to eq("inquiries" => "manage")
      reset = AuditLog.where(action: "staff_role.reset_to_default").order(:id).last
      expect(reset.metadata_json).to include("permissions_removed" => { "media.assets" => "view" }, "staff_affected" => 2)
    end

    it "keeps each built-in's default name reserved so Reset to default always works" do
      role = StaffRoleDefaults.role!("inquiries-desk")
      patch "/api/v1/admin/staff_roles/#{role.id}", params: { name: "Front desk" }.to_json, headers: json_headers(owner_headers)
      expect(response).to have_http_status(:ok)

      post "/api/v1/admin/staff_roles", params: { name: "inquiries DESK", permissions: { "inquiries" => "view" } }.to_json,
                                         headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("reserved for the built-in Inquiries desk role")
      hr = StaffRoleDefaults.role!("hr")
      patch "/api/v1/admin/staff_roles/#{hr.id}", params: { name: "Inquiries desk" }.to_json, headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)

      post "/api/v1/admin/staff_roles/#{role.id}/reset", headers: owner_headers
      expect(response).to have_http_status(:ok)
      expect(role.reload.name).to eq("Inquiries desk")
    end

    it "still answers 422, not 500, if a reset hits a name collision from older data" do
      role = StaffRoleDefaults.role!("inquiries-desk")
      role.update!(name: "Front desk")
      custom_role!("Placeholder", { "inquiries" => "view" }).update_columns(name: "Inquiries desk")

      post "/api/v1/admin/staff_roles/#{role.id}/reset", headers: owner_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["error"]).to eq("validation_failed")
      expect(role.reload.name).to eq("Front desk")
      expect(AuditLog.where(action: "staff_role.reset_to_default")).to be_empty
    end

    it "refuses with 422: editing or resetting Owner, deleting a built-in or in-use role, disallowed or unknown levels" do
      owner_role = StaffRoleDefaults.owner_role
      patch "/api/v1/admin/staff_roles/#{owner_role.id}", params: { name: "Boss" }.to_json, headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("owner_role_fixed")

      post "/api/v1/admin/staff_roles/#{owner_role.id}/reset", headers: owner_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("owner_role_fixed")

      StaffRoleDefaults::ROLES.each do |definition|
        delete "/api/v1/admin/staff_roles/#{StaffRoleDefaults.role!(definition[:slug]).id}", headers: owner_headers
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["code"]).to eq("built_in_role")
      end

      custom = custom_role!("In use", "media.assets" => "view")
      holder = staff_with_roles!(custom)
      delete "/api/v1/admin/staff_roles/#{custom.id}", headers: owner_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("role_in_use")

      read_only = StaffRoleDefaults.role!("read-only")
      { "pickup.fulfill" => "view", "admin.audit_logs" => "manage" }.each do |key, level|
        patch "/api/v1/admin/staff_roles/#{read_only.id}", params: { permissions: { key => level } }.to_json, headers: json_headers(owner_headers)
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["code"]).to eq("level_not_allowed")
      end
      post "/api/v1/admin/staff_roles", params: { name: "Bad", permissions: { "made.up" => "view" } }.to_json, headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("unknown_permission")
      # A typo set to "none" is refused too, instead of clearing every grant on the role.
      patch "/api/v1/admin/staff_roles/#{read_only.id}", params: { permissions: { "ambros.homepag" => "none" } }.to_json,
                                                         headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("unknown_permission")
      expect(read_only.reload.permission_levels).not_to be_empty

      post "/api/v1/admin/staff_roles/#{custom.id}/reset", headers: owner_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("not_built_in")

      # Once its last assignment is removed (a deactivated person may be left with none), it goes.
      holder.update!(deactivated_at: Time.current)
      patch "/api/v1/admin/staff_users/#{holder.id}", params: { role_assignments: [] }.to_json, headers: json_headers(owner_headers)
      expect(response).to have_http_status(:ok)
      delete "/api/v1/admin/staff_roles/#{custom.id}", headers: owner_headers
      expect(response).to have_http_status(:ok)
      deleted = AuditLog.where(action: "staff_role.deleted").order(:id).last
      expect(deleted.metadata_json).to include("role_slug" => custom.slug, "staff_affected" => 0,
                                               "permissions_removed" => { "media.assets" => "view" })
    end
  end

  describe "staff assignments" do
    it "assigns scoped roles, audits before/after assignments and effective permissions, and refuses scoped Owner" do
      person = staff_with_roles!("read-only")
      patch "/api/v1/admin/staff_users/#{person.id}",
            params: { role_assignments: [ { role_slug: "inquiries-desk", branch_id: saipan.id }, { role_slug: "read-only" } ] }.to_json,
            headers: json_headers(owner_headers)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("staff_user", "roles").map { |r| [ r["role_slug"], r["scope"], r["branch_id"] ] })
        .to contain_exactly([ "inquiries-desk", "branch", saipan.id ], [ "read-only", "all", nil ])
      expect(response.parsed_body.dig("staff_user", "access_summary", "sentences").join(" ")).to include("Can edit customer inquiries (Roles Saipan only)")

      audit = AuditLog.where(action: "staff.updated").order(:id).last
      meta = audit.metadata_json
      expect(meta["assignments_before"]).to eq([ { "role_slug" => "read-only", "role_label" => "Read-only", "scope" => "all" } ])
      expect(meta["assignments_after"].map { |a| a["role_slug"] }).to contain_exactly("inquiries-desk", "read-only")
      expect(meta["permissions_before"]).not_to have_key("inquiries")
      expect(meta.dig("permissions_after", "inquiries", "manage")).to eq("all" => false, "branch_ids" => [ saipan.id ], "pickup_store_ids" => [])
      expect(meta.to_json).not_to include(person.email)

      patch "/api/v1/admin/staff_users/#{person.id}",
            params: { role_assignments: [ { role_slug: "owner", branch_id: guam.id } ] }.to_json,
            headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("owner_scope_invalid")

      patch "/api/v1/admin/staff_users/#{person.id}", params: { role_assignments: [] }.to_json, headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("role_assignments_required")
    end

    it "deactivates and reactivates, restoring and auditing the same assignments" do
      person = staff_with_roles!([ "hr", { branch: guam } ])
      post "/api/v1/admin/staff_users/#{person.id}/deactivate", headers: owner_headers
      expect(response).to have_http_status(:ok)

      get "/api/v1/admin/staff_users", headers: owner_headers
      listed = response.parsed_body["staff_users"].find { |u| u["id"] == person.id }
      expect(listed["status"]).to eq("deactivated")
      expect(listed["roles"].map { |r| r["role_slug"] }).to eq([ "hr" ])

      confirmed = [ { role_id: StaffRoleDefaults.role!("hr").id, branch_id: guam.id, pickup_store_id: nil } ]
      post "/api/v1/admin/staff_users/#{person.id}/reactivate", params: {}.to_json, headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("expected_assignments_required")

      # Another Owner widens the deactivated person's roles while this Owner's confirmation is open.
      person.staff_role_assignments.create!(staff_role: StaffRoleDefaults.owner_role)
      post "/api/v1/admin/staff_users/#{person.id}/reactivate", params: { expected_assignments: confirmed }.to_json,
                                                                 headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("assignments_changed")
      expect(person.reload.deactivated?).to be(true)
      person.staff_role_assignments.joins(:staff_role).where(staff_roles: { is_owner: true }).destroy_all

      post "/api/v1/admin/staff_users/#{person.id}/reactivate", params: { expected_assignments: confirmed }.to_json,
                                                                 headers: json_headers(owner_headers)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("staff_user", "active")).to be(true)
      audit = AuditLog.where(action: "staff.reactivated").order(:id).last
      expect(audit.metadata_json["assignments_restored"]).to eq(
        [ { "role_slug" => "hr", "role_label" => "HR", "scope" => "branch", "branch_id" => guam.id } ]
      )
    end

    it "calls Clerk only after the Owner lock's transaction commits, on invite and on resend" do
      baseline = ActiveRecord::Base.connection.open_transactions
      depths = []
      allow(ClerkInvitationClient).to receive(:deliver!) do
        depths << ActiveRecord::Base.connection.open_transactions
        ClerkInvitationClient::Result.new(dispatched: true, invitation_id: "inv_after_commit_#{depths.size}", status: "pending")
      end

      post "/api/v1/admin/staff_users",
           params: { email: "after-commit@example.test", full_name: "After Commit", role_assignments: [ { role_slug: "hr" } ] }.to_json,
           headers: json_headers(owner_headers)
      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("staff_user", "clerk_invitation_id")).to eq("inv_after_commit_1")

      pending_person = staff_with_roles!("read-only", bound: false)
      post "/api/v1/admin/staff_users/#{pending_person.id}/resend_invite", headers: owner_headers
      expect(response).to have_http_status(:ok)

      expect(depths).to eq([ baseline, baseline ])
      expect(AuditLog.where(action: %w[staff.invited staff.invite_resent]).pluck(:action)).to contain_exactly("staff.invited", "staff.invite_resent")
    end

    it "says which duplicate a unique index refused: the email, or a role listed twice" do
      person = staff_with_roles!("read-only")
      allow(StaffUser).to receive(:create!).and_raise(
        ActiveRecord::RecordNotUnique, "duplicate key value violates unique constraint \"index_staff_users_on_email\""
      )
      post "/api/v1/admin/staff_users",
           params: { email: "taken@example.test", full_name: "Taken", role_assignments: [ { role_slug: "hr" } ] }.to_json,
           headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("duplicate_staff_email")
      expect(response.parsed_body["message"]).to eq("Someone with that email is already on the staff list.")

      allow(StaffAccessAdmin).to receive(:replace_assignments!).and_raise(
        ActiveRecord::RecordNotUnique, "duplicate key value violates unique constraint \"index_staff_role_assignments_unique_scope\""
      )
      patch "/api/v1/admin/staff_users/#{person.id}",
            params: { role_assignments: [ { role_slug: "hr" } ] }.to_json,
            headers: json_headers(owner_headers)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("duplicate_role_assignment")
      expect(response.parsed_body["message"]).to eq("That role is listed twice for the same place. Remove one of them.")
    end

    it "audits a failed Clerk invite, removing a never-invited new person but keeping a resend's person" do
      allow(ClerkInvitationClient).to receive(:deliver!).and_raise(ClerkInvitationClient::DeliveryError, "Clerk said no")

      expect do
        post "/api/v1/admin/staff_users",
             params: { email: "clerk-no@example.test", full_name: "Clerk No", role_assignments: [ { role_slug: "hr" } ] }.to_json,
             headers: json_headers(owner_headers)
      end.not_to change(StaffUser, :count)
      expect(response).to have_http_status(:bad_gateway)
      expect(response.parsed_body["code"]).to eq("clerk_invitation_failed")
      expect(StaffRoleAssignment.joins(:staff_user).where(staff_users: { email: "clerk-no@example.test" })).to be_empty
      expect(AuditLog.where(action: "staff.invite_failed").last.metadata_json).to eq("resend" => false, "staff_record_removed" => true)

      pending_person = staff_with_roles!("read-only", bound: false)
      post "/api/v1/admin/staff_users/#{pending_person.id}/resend_invite", headers: owner_headers
      expect(response).to have_http_status(:bad_gateway)
      expect(StaffUser.exists?(pending_person.id)).to be(true)
      expect(AuditLog.where(action: "staff.invite_failed").last.metadata_json).to eq("resend" => true, "staff_record_removed" => false)
    end

    it "never binds a sign-in to a person whose invite hasn't been delivered, and binds once it has" do
      pending_person = StaffUser.create!(email: "in-flight@example.test", full_name: "In Flight", invited_by: owner)
      pending_person.staff_role_assignments.create!(staff_role: StaffRoleDefaults.role!("hr"))
      token = build_staff_jwt(sub: "user_in_flight", email: "in-flight@example.test", email_verified: true, mfa: true)

      get "/api/v1/admin/me", headers: auth_headers(token)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_not_invited")
      expect(pending_person.reload.clerk_user_id).to be_nil

      pending_person.record_invitation!(invited_by: owner, clerk_invitation_id: "inv_in_flight")
      get "/api/v1/admin/me", headers: auth_headers(token)
      expect(response).to have_http_status(:ok)
      expect(pending_person.reload.clerk_user_id).to eq("user_in_flight")
    end

    it "refuses other Owner changes to a new person while their first invite is in flight" do
      pending_person = StaffUser.create!(email: "in-flight-2@example.test", full_name: "In Flight", invited_by: owner)
      pending_person.staff_role_assignments.create!(staff_role: StaffRoleDefaults.role!("read-only"))
      expect(ClerkInvitationClient).not_to receive(:deliver!)

      [
        [ :patch, "/api/v1/admin/staff_users/#{pending_person.id}", { role_assignments: [ { role_slug: "owner" } ] } ],
        [ :post, "/api/v1/admin/staff_users/#{pending_person.id}/deactivate", nil ],
        [ :post, "/api/v1/admin/staff_users/#{pending_person.id}/resend_invite", nil ]
      ].each do |method, path, body|
        send(method, path, params: body&.to_json, headers: json_headers(owner_headers))
        expect(response).to have_http_status(:unprocessable_content), "#{method} #{path}"
        expect(response.parsed_body["code"]).to eq("invite_in_flight")
      end
      expect(pending_person.reload.staff_role_assignments.map { |a| a.staff_role.slug }).to eq([ "read-only" ])

      # Past the delivery window the invite is a failed one the Owner can fix and resend.
      pending_person.update_columns(created_at: (StaffUser::INVITE_DELIVERY_WINDOW + 1.minute).ago)
      patch "/api/v1/admin/staff_users/#{pending_person.id}", params: { role_assignments: [ { role_slug: "hr" } ] }.to_json,
                                                              headers: json_headers(owner_headers)
      expect(response).to have_http_status(:ok)
    end

    it "keeps a new person another Owner changed before this attempt's invite failed" do
      allow(ClerkInvitationClient).to receive(:deliver!) do |user|
        # The delivery outlives the in-flight window; another Owner then saves a role change.
        user.update_columns(created_at: (StaffUser::INVITE_DELIVERY_WINDOW + 1.minute).ago)
        user.staff_role_assignments.create!(staff_role: StaffRoleDefaults.role!("read-only"))
        raise ClerkInvitationClient::DeliveryError, "Clerk said no"
      end

      post "/api/v1/admin/staff_users",
           params: { email: "edited-meanwhile@example.test", full_name: "Edited Meanwhile", role_assignments: [ { role_slug: "hr" } ] }.to_json,
           headers: json_headers(owner_headers)
      expect(response).to have_http_status(:bad_gateway)
      kept = StaffUser.find_by(email: "edited-meanwhile@example.test")
      expect(kept).to be_present
      expect(kept.staff_role_assignments.map { |a| a.staff_role.slug }).to contain_exactly("hr", "read-only")
      expect(AuditLog.where(action: "staff.invite_failed").last.metadata_json).to eq("resend" => false, "staff_record_removed" => false)
    end

    it "re-checks the acting Owner inside the lock before refusing a resend to a deactivated person" do
      expect(ClerkInvitationClient).not_to receive(:deliver!)
      deactivated = staff_with_roles!("read-only", bound: false, deactivated: true)

      post "/api/v1/admin/staff_users/#{deactivated.id}/resend_invite", headers: owner_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("staff_deactivated")

      # An Owner revoked after the request passed require_owner! (simulated by skipping it) gets
      # 403 from the in-lock re-check, not the 422 about the target.
      revoked = staff_with_roles!("read-only")
      allow_any_instance_of(Api::V1::Admin::StaffUsersController).to receive(:require_owner!).and_return(nil)
      post "/api/v1/admin/staff_users/#{deactivated.id}/resend_invite", headers: staff_headers(revoked)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("owner_required")
    end

    it "refuses a role_id that isn't a plain id instead of reading its leading digits" do
      person = staff_with_roles!("read-only")
      hr = StaffRoleDefaults.role!("hr")
      [ "#{hr.id}abc", " #{hr.id}x", "0", "-#{hr.id}" ].each do |raw|
        patch "/api/v1/admin/staff_users/#{person.id}", params: { role_assignments: [ { role_id: raw } ] }.to_json,
                                                        headers: json_headers(owner_headers)
        expect(response).to have_http_status(:unprocessable_content), raw
        expect(response.parsed_body["code"]).to eq("unknown_role")
      end
      patch "/api/v1/admin/staff_users/#{person.id}", params: { role_assignments: [ { role_id: " #{hr.id} " } ] }.to_json,
                                                      headers: json_headers(owner_headers)
      expect(response).to have_http_status(:ok)
    end

    it "reports the platform mode so the admin can label the test site" do
      allow(PlatformMode).to receive(:current).and_return("preview")
      get "/api/v1/admin/me", headers: staff_headers(staff_with_roles!("read-only"))
      expect(response.parsed_body["platform_mode"]).to eq("preview")

      allow(PlatformMode).to receive(:current).and_return("production")
      get "/api/v1/admin/me", headers: owner_headers
      expect(response.parsed_body["platform_mode"]).to eq("production")
    end

    it "reports the active Owner count so the admin can warn while there are fewer than two" do
      get "/api/v1/admin/me", headers: owner_headers
      expect(response.parsed_body["active_owner_count"]).to eq(1)
      get "/api/v1/admin/staff_users", headers: owner_headers
      expect(response.parsed_body["active_owner_count"]).to eq(1)

      staff_with_roles!("owner")
      get "/api/v1/admin/me", headers: owner_headers
      expect(response.parsed_body["active_owner_count"]).to eq(2)

      get "/api/v1/admin/me", headers: staff_headers(staff_with_roles!("read-only"))
      expect(response.parsed_body).not_to have_key("active_owner_count")
    end
  end

  describe "MFA for the whole session (switch on)" do
    before { require_staff_mfa! }

    it "requires two-step sign-in for view-level sensitive access on every admin request" do
      viewer = staff_with_roles!(custom_role!("Applicant viewer", "careers.applications" => "view", "ambros.brands" => "view"))
      [ "/api/v1/admin/me", "/api/v1/admin/brands", "/api/v1/admin/job_applications" ].each do |path|
        get path, headers: staff_headers(viewer, mfa: false)
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      end
      get "/api/v1/admin/brands", headers: staff_headers(viewer, mfa: true)
      expect(response).to have_http_status(:ok)
    end

    it "applies a mid-session role edit on the very next request, from live rows and the live token" do
      # A role with no sensitive permission (Current Guam marketing holds QR batches, sensitive since
      # slice Q6), so the session starts without two-step sign-in.
      events_role = custom_role!("Events and promotions", "current.events" => "manage", "current.promotions" => "manage")
      marketer = staff_with_roles!(events_role)
      session = staff_headers(marketer, mfa: false)
      get "/api/v1/admin/me", headers: session
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["mfa_required"]).to be(false)

      role = events_role
      patch "/api/v1/admin/staff_roles/#{role.id}",
            params: { permissions: role.permission_levels.merge("admin.audit_logs" => "view") }.to_json,
            headers: json_headers(owner_headers)
      expect(response).to have_http_status(:ok)

      get "/api/v1/admin/promotions", headers: session
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      marketer.reload
      expect(marketer.mfa_verified_at).to be_nil
    end
  end

  describe "write pickers follow the manage scope" do
    it "offers only branches the person can manage for announcements and application templates" do
      person = staff_with_roles!("read-only", [ "island-manager", { branch: saipan } ], [ "hr", { branch: saipan } ])
      headers = staff_headers(person)

      get "/api/v1/admin/announcements", headers: headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["branches"].map { |b| b["id"] }).to include(guam.id, saipan.id)
      expect(response.parsed_body["manageable_branches"].map { |b| b["id"] }).to eq([ saipan.id ])
      expect(response.parsed_body["can_manage_global"]).to be(false)

      get "/api/v1/admin/application_form_templates", headers: headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["branches"].map { |b| b["id"] }).to include(guam.id, saipan.id)
      expect(response.parsed_body["manageable_branches"].map { |b| b["id"] }).to eq([ saipan.id ])
    end
  end

  describe "application templates re-check permission under the row lock" do
    let(:saipan_hr) { staff_with_roles!([ "hr", { branch: saipan } ]) }
    let!(:template) do
      ApplicationFormTemplate.create!(
        branch: saipan, slug: "lock-recheck-template", name: "Saipan Lock Template",
        fields_json: [ { "key" => "ready", "label" => "Ready?", "field_type" => "yes_no", "required" => true } ],
        active: true
      )
    end

    # Another request moves the template to Guam between the first lookup and lock!.
    def move_to_guam_while_waiting_for_lock
      allow_any_instance_of(ApplicationFormTemplate).to receive(:lock!).and_wrap_original do |original, *args|
        ApplicationFormTemplate.where(id: template.id).update_all(branch_id: guam.id)
        original.call(*args)
      end
    end

    it "refuses an edit once the locked row is outside the person's scope" do
      move_to_guam_while_waiting_for_lock
      patch "/api/v1/admin/application_form_templates/#{template.id}", params: { name: "Hijacked" }.to_json,
                                                                         headers: json_headers(staff_headers(saipan_hr))
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("template_scope_forbidden")
      expect(template.reload.name).to eq("Saipan Lock Template")
    end

    it "refuses a delete once the locked row is outside the person's scope" do
      move_to_guam_while_waiting_for_lock
      delete "/api/v1/admin/application_form_templates/#{template.id}", headers: staff_headers(saipan_hr)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("template_scope_forbidden")
      expect(ApplicationFormTemplate.exists?(template.id)).to be(true)
    end

    it "still edits and deletes when the locked row stays in scope" do
      patch "/api/v1/admin/application_form_templates/#{template.id}", params: { name: "Renamed" }.to_json,
                                                                         headers: json_headers(staff_headers(saipan_hr))
      expect(response).to have_http_status(:ok)
      expect(template.reload.name).to eq("Renamed")

      delete "/api/v1/admin/application_form_templates/#{template.id}", headers: staff_headers(saipan_hr)
      expect(response).to have_http_status(:ok)
      expect(ApplicationFormTemplate.exists?(template.id)).to be(false)
    end
  end

  describe "Preview as role" do
    it "refuses an array scope id instead of treating it as Everything" do
      role = StaffRoleDefaults.role!("island-manager")
      get "/api/v1/admin/staff_roles/#{role.id}/preview?branch_id[]=", headers: owner_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("assignment_scope_invalid")
    end

    it "refuses a branch or store that doesn't exist with 422" do
      role = StaffRoleDefaults.role!("island-manager")
      [ { branch_id: Branch.maximum(:id) + 1 }, { pickup_store_id: PickupStore.maximum(:id) + 1 } ].each do |scope|
        get "/api/v1/admin/staff_roles/#{role.id}/preview", params: scope, headers: owner_headers
        expect(response).to have_http_status(:unprocessable_content), scope.inspect
        expect(response.parsed_body["code"]).to eq("assignment_scope_invalid")
      end
    end

    it "is read-only, has no side effects, and ignores any impersonation header" do
      role = StaffRoleDefaults.role!("island-manager")
      counts = -> { [ AuditLog.count, StaffRole.count, StaffRolePermission.count, StaffRoleAssignment.count, StaffUser.count ] }
      viewer = staff_with_roles!("read-only")
      before = counts.call
      updated_at = role.reload.updated_at

      get "/api/v1/admin/staff_roles/#{role.id}/preview", params: { branch_id: saipan.id }, headers: owner_headers
      expect(response).to have_http_status(:ok)
      preview = response.parsed_body["preview"]
      expect(preview["read_only"]).to be(true)
      expect(preview["scope"]).to eq("kind" => "branch", "branch_id" => saipan.id, "pickup_store_id" => nil)
      expect(preview["permitted_sections"]).to include("branches", "inquiries", "careers", "applications")
      expect(preview["permitted_sections"]).not_to include("staff", "roles", "brands")
      expect(preview.dig("permissions", "careers.applications", "manage", "branch_ids")).to eq([ saipan.id ])
      expect(preview.dig("permissions", "inquiries", "manage")).to eq("all" => false, "branch_ids" => [ saipan.id ], "pickup_store_ids" => [])
      expect(preview["dropped_by_scope"]).to eq([])
      expect(counts.call).to eq(before)
      expect(role.reload.updated_at).to eq(updated_at)

      get "/api/v1/admin/staff_roles/#{role.id}/preview", headers: owner_headers
      expect(response.parsed_body.dig("preview", "dropped_by_scope")).to eq([ "careers.applications" ])

      get "/api/v1/admin/staff_roles/#{StaffRoleDefaults.role!('current-guam-marketing').id}/preview",
          params: { branch_id: guam.id }, headers: owner_headers
      expect(response.parsed_body.dig("preview", "dropped_by_scope")).to include("current.events", "media.assets")
      expect(response.parsed_body.dig("preview", "permitted_sections")).to eq([ "dashboard" ])

      get "/api/v1/admin/me", headers: staff_headers(viewer).merge("X-Preview-Role" => StaffRoleDefaults.owner_role.id.to_s,
                                                                   "X-Impersonate-Staff-User" => owner.id.to_s)
      expect(response.parsed_body["is_owner"]).to be(false)
      expect(response.parsed_body["permitted_sections"]).not_to include("staff")
      expect(counts.call).to eq(before)
    end

    it "refuses an Owner preview with a scope (422)" do
      get "/api/v1/admin/staff_roles/#{StaffRoleDefaults.owner_role.id}/preview", params: { branch_id: guam.id }, headers: owner_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("owner_scope_invalid")
    end
  end

  describe "/admin/me" do
    it "returns view and manage scopes separately per key and no role-name-derived flags" do
      StaffRoleDefaults.role!("read-only").staff_role_permissions.create!(permission_key: "inquiries", level: "view")
      person = staff_with_roles!("read-only", [ "inquiries-desk", { branch: saipan } ])
      get "/api/v1/admin/me", headers: staff_headers(person)
      inquiries = response.parsed_body.dig("permissions", "inquiries")
      expect(inquiries["view"]).to eq("all" => true, "branch_ids" => [ saipan.id ], "pickup_store_ids" => [])
      expect(inquiries["manage"]).to eq("all" => false, "branch_ids" => [ saipan.id ], "pickup_store_ids" => [])
      expect(response.parsed_body.dig("permissions", "pickup.fulfill")).to be_nil
    end
  end

  describe "inquiry assignee lookup (SQL treats Owner as holding everything)" do
    it "lists Owners and staff with inquiries: manage on one assignment covering the branch" do
      saipan_desk = staff_with_roles!([ "inquiries-desk", { branch: saipan } ])
      all_desk = staff_with_roles!("inquiries-desk")
      viewer = staff_with_roles!(custom_role!("Inquiry viewer", "inquiries" => "view"))
      store_scoped = staff_with_roles!([ "inquiries-desk", { store: store } ])
      Inquiry.create!(kind: "general", branch: guam, contact_name: "Synthetic", contact_email: "q@example.test", message: "Synthetic")

      get "/api/v1/admin/inquiries", params: { branch_id: guam.id }, headers: owner_headers
      ids = response.parsed_body["assignable_staff"].map { |s| s["id"] }
      expect(ids).to include(owner.id, all_desk.id)
      expect(ids).not_to include(saipan_desk.id, viewer.id, store_scoped.id)

      get "/api/v1/admin/inquiries", params: { branch_id: saipan.id }, headers: owner_headers
      expect(response.parsed_body["assignable_staff"].map { |s| s["id"] }).to include(owner.id, all_desk.id, saipan_desk.id)
    end
  end
end
