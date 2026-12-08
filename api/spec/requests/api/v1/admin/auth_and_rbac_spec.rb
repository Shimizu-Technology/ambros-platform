require "rails_helper"

RSpec.describe "Admin Clerk Auth, MFA, and 5-Role RBAC", type: :request do
  let!(:guam) do
    Branch.create!(slug: "guam-hq", name: "Guam Headquarters", territory_code: "GU", timezone: "Pacific/Guam")
  end
  let!(:saipan) do
    Branch.create!(slug: "saipan-marpac", name: "Saipan Branch", territory_code: "MP", timezone: "Pacific/Guam")
  end
  let!(:store) do
    PickupStore.create!(slug: "guam-tamuning-central", name: "Tamuning Pickup Point", village: "Tamuning")
  end

  let!(:super_admin) do
    user = StaffUser.create!(
      clerk_user_id: "user_super_admin",
      email: "super-admin@example.test",
      full_name: "Synthetic Super Admin"
    )
    user.staff_role_assignments.create!(role: "super_admin")
    user
  end

  let!(:hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_hr_manager",
      email: "hr-manager@example.test",
      full_name: "Synthetic HR Manager"
    )
    user.staff_role_assignments.create!(role: "hr_manager", branch: guam)
    user
  end

  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_marketing",
      email: "marketing@example.test",
      full_name: "Synthetic Marketing Lead"
    )
    user.staff_role_assignments.create!(role: "marketing")
    user
  end

  let!(:branch_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_branch_manager",
      email: "branch-manager@example.test",
      full_name: "Synthetic Branch Manager"
    )
    user.staff_role_assignments.create!(role: "branch_manager", branch: saipan)
    user
  end

  let!(:rewards_ops_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_rewards_ops",
      email: "rewards-ops@example.test",
      full_name: "Synthetic Pickup Clerk"
    )
    user.staff_role_assignments.create!(role: "rewards_ops", pickup_store: store)
    user
  end

  before do
    configure_test_clerk_jwks!
  end

  describe "authentication & identity lane guards" do
    it "returns 401 when signed out (no Authorization header)" do
      get "/api/v1/admin/me"

      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("missing_staff_token")
    end

    it "returns 401 for malformed or expired tokens" do
      expired = build_staff_jwt(sub: super_admin.clerk_user_id, mfa: true, exp: 10.minutes.ago.to_i)
      get "/api/v1/admin/me", headers: auth_headers(expired)
      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("invalid_staff_token")

      get "/api/v1/admin/me", headers: auth_headers("not.a.valid.jwt")
      expect(response).to have_http_status(:unauthorized)
    end

    it "returns 401 for cross-lane consumer tokens" do
      consumer_token = build_staff_jwt(sub: super_admin.clerk_user_id, mfa: true, lane: "consumer")
      get "/api/v1/admin/me", headers: auth_headers(consumer_token)

      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("invalid_staff_token")
    end

    it "returns 403 staff_not_invited when Clerk user has no staff_users row" do
      stranger_token = build_staff_jwt(sub: "user_uninvited_stranger", email: "stranger@example.test", mfa: true)
      get "/api/v1/admin/me", headers: auth_headers(stranger_token)

      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["error"]).to eq("access_denied")
      expect(response.parsed_body["code"]).to eq("staff_not_invited")
    end

    it "returns 403 staff_deactivated immediately after deactivation" do
      marketing_user.deactivate!
      token = build_staff_jwt(sub: marketing_user.clerk_user_id)

      get "/api/v1/admin/me", headers: auth_headers(token)

      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["error"]).to eq("access_denied")
      expect(response.parsed_body["code"]).to eq("staff_deactivated")
    end

    it "binds clerk_user_id on first sign-in for an invited staff user with matching verified email" do
      invited = StaffUser.create!(email: "new-hire@example.test", full_name: "Synthetic New Hire")
      invited.staff_role_assignments.create!(role: "marketing")

      token = build_staff_jwt(sub: "user_new_hire_clerk", email: "new-hire@example.test")
      get "/api/v1/admin/me", headers: auth_headers(token)

      expect(response).to have_http_status(:ok)
      expect(invited.reload.clerk_user_id).to eq("user_new_hire_clerk")
    end
  end

  describe "server-side MFA enforcement for super_admin and hr_manager" do
    it "returns 403 staff_mfa_required for super_admin without MFA claim or mfa_verified_at" do
      unverified_token = build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, -1 ])

      get "/api/v1/admin/me", headers: auth_headers(unverified_token)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["error"]).to eq("mfa_required")
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")

      get "/api/v1/admin/staff_users", headers: auth_headers(unverified_token)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      expect(response.parsed_body).not_to have_key("staff_users")
    end

    it "returns 403 staff_mfa_required for hr_manager without MFA" do
      unverified_token = build_staff_jwt(sub: hr_manager.clerk_user_id)

      get "/api/v1/admin/me", headers: auth_headers(unverified_token)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["error"]).to eq("mfa_required")
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
    end

    it "allows super_admin and hr_manager when JWT has valid fva or amr MFA claim" do
      sa_token = build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 2, 1 ])
      get "/api/v1/admin/me", headers: auth_headers(sa_token)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["mfa_verified"]).to be(true)

      hr_token = build_staff_jwt(sub: hr_manager.clerk_user_id, amr: [ "pwd", "totp" ])
      get "/api/v1/admin/me", headers: auth_headers(hr_token)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["permitted_sections"]).to include("careers", "applications")
      expect(response.parsed_body["permitted_sections"]).not_to include("staff", "audit_logs", "brands")
    end

    it "allows non-MFA roles (marketing, branch_manager, rewards_ops) on /me without MFA" do
      [ marketing_user, branch_manager, rewards_ops_user ].each do |user|
        token = build_staff_jwt(sub: user.clerk_user_id)
        get "/api/v1/admin/me", headers: auth_headers(token)
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["mfa_required"]).to be(false)
      end
    end
  end

  describe "super_admin staff management & audit logs" do
    let(:sa_headers) { auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 1, 1 ])) }

    it "supports listing, inviting, updating, resending invite, deactivating, and viewing audit logs" do
      get "/api/v1/admin/staff_users", headers: sa_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["staff_users"].size).to eq(5)
      expect(response.parsed_body["branches"].map { |b| b["slug"] }).to include("guam-hq", "saipan-marpac")

      post "/api/v1/admin/staff_users",
           params: {
             email: "Invited.Clerk@Example.Test",
             full_name: "Synthetic Invited Clerk",
             role_assignments: [ { role: "rewards_ops", pickup_store_id: store.id } ]
           },
           as: :json,
           headers: sa_headers

      expect(response).to have_http_status(:created)
      created_id = response.parsed_body.dig("staff_user", "id")
      expect(response.parsed_body.dig("staff_user", "email")).to eq("invited.clerk@example.test")
      expect(response.parsed_body.dig("staff_user", "status")).to eq("invited")

      patch "/api/v1/admin/staff_users/#{created_id}",
            params: {
              full_name: "Synthetic Updated Manager",
              role_assignments: [ { role: "branch_manager", branch_id: guam.id } ]
            },
            as: :json,
            headers: sa_headers

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("staff_user", "roles", 0, "role")).to eq("branch_manager")
      expect(response.parsed_body.dig("staff_user", "roles", 0, "branch_id")).to eq(guam.id)

      post "/api/v1/admin/staff_users/#{created_id}/resend_invite", headers: sa_headers
      expect(response).to have_http_status(:ok)

      post "/api/v1/admin/staff_users/#{created_id}/deactivate", headers: sa_headers
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("staff_user", "active")).to be(false)

      get "/api/v1/admin/audit_logs", headers: sa_headers
      expect(response).to have_http_status(:ok)
      actions = response.parsed_body["audit_logs"].map { |l| l["action"] }
      expect(actions).to include("staff.invited", "staff.updated", "staff.invite_resent", "staff.deactivated")
      expect(response.parsed_body["audit_logs"].to_json).not_to include("invited.clerk@example.test")
    end

    it "rejects invalid role-scope combinations with 422" do
      post "/api/v1/admin/staff_users",
           params: {
             email: "bad-scope@example.test",
             full_name: "Bad Scope User",
             role_assignments: [ { role: "branch_manager", branch_id: nil } ]
           },
           as: :json,
           headers: sa_headers

      expect(response).to have_http_status(:unprocessable_content)
    end

    it "prevents self-deactivation and removing the last active super_admin" do
      post "/api/v1/admin/staff_users/#{super_admin.id}/deactivate", headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("cannot_deactivate_self")

      patch "/api/v1/admin/staff_users/#{super_admin.id}",
            params: { role_assignments: [ { role: "marketing" } ] },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("last_super_admin")
    end
  end

  describe "403 enforcement for non-super_admin roles on staff & audit endpoints" do
    it "denies hr_manager, marketing, branch_manager, and rewards_ops with 403" do
      non_super_admins = [
        [ hr_manager, true ],
        [ marketing_user, false ],
        [ branch_manager, false ],
        [ rewards_ops_user, false ]
      ]

      non_super_admins.each do |user, needs_mfa|
        headers = auth_headers(build_staff_jwt(sub: user.clerk_user_id, mfa: needs_mfa))

        get "/api/v1/admin/staff_users", headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.roles} on GET staff_users"

        post "/api/v1/admin/staff_users",
             params: { email: "blocked@example.test", full_name: "Blocked", role_assignments: [ { role: "marketing" } ] },
             as: :json,
             headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.roles} on POST staff_users"

        patch "/api/v1/admin/staff_users/#{marketing_user.id}",
              params: { full_name: "Blocked" },
              as: :json,
              headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.roles} on PATCH staff_users"

        post "/api/v1/admin/staff_users/#{marketing_user.id}/resend_invite", headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.roles} on resend_invite"

        post "/api/v1/admin/staff_users/#{marketing_user.id}/deactivate", headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.roles} on deactivate"

        get "/api/v1/admin/audit_logs", headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.roles} on GET audit_logs"
      end
    end
  end
end
