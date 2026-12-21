require "rails_helper"

RSpec.describe "Admin Clerk Auth, MFA, and 5-Role RBAC", type: :request do
  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:saipan) do
    Branch.find_or_create_by!(slug: "saipan-marpac") do |b|
      b.name = "Saipan Branch"
      b.territory_code = "MP"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:store) do
    PickupStore.find_or_create_by!(slug: "guam-tamuning-central") do |s|
      s.name = "Tamuning Pickup Point"
      s.village = "Tamuning"
    end
  end

  let!(:super_admin) do
    user = StaffUser.create!(
      clerk_user_id: "user_super_admin",
      email: "super-admin@example.test",
      full_name: "Synthetic Super Admin"
    )
    LegacyStaffRoles.assign!(user, "super_admin")
    user
  end

  let!(:hr_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_hr_manager",
      email: "hr-manager@example.test",
      full_name: "Synthetic HR Manager"
    )
    LegacyStaffRoles.assign!(user, "hr_manager", branch: guam)
    user
  end

  let!(:marketing_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_marketing",
      email: "marketing@example.test",
      full_name: "Synthetic Marketing Lead"
    )
    LegacyStaffRoles.assign!(user, "marketing")
    user
  end

  let!(:branch_manager) do
    user = StaffUser.create!(
      clerk_user_id: "user_branch_manager",
      email: "branch-manager@example.test",
      full_name: "Synthetic Branch Manager"
    )
    LegacyStaffRoles.assign!(user, "branch_manager", branch: saipan)
    user
  end

  let!(:rewards_ops_user) do
    user = StaffUser.create!(
      clerk_user_id: "user_rewards_ops",
      email: "rewards-ops@example.test",
      full_name: "Synthetic Pickup Clerk"
    )
    LegacyStaffRoles.assign!(user, "rewards_ops", pickup_store: store)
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
      # Slice SI1: staff read a plain sentence, never the verifier's reason.
      expect(response.parsed_body["message"]).to eq("Your sign-in has ended. Sign in again.")

      get "/api/v1/admin/me", headers: auth_headers("not.a.valid.jwt")
      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["message"]).to eq("Your sign-in has ended. Sign in again.")
    end

    it "logs the verifier's reason on one escaped line, so a crafted token can't forge log lines" do
      forged = "kid not found: evil\nI, [2026-12-11] INFO -- : [admin auth] staff signed in"
      log = StringIO.new
      original_logger = Rails.logger
      Rails.logger = ActiveSupport::Logger.new(log)
      begin
        [ ClerkStaffJwtVerifier::VerificationError, ClerkStaffJwtVerifier::TokenExpiredError ].each do |error|
          allow(ClerkStaffJwtVerifier).to receive(:verify).and_raise(error, forged)
          get "/api/v1/admin/me", headers: auth_headers("crafted.jwt.token")
          expect(response.parsed_body["message"]).to eq("Your sign-in has ended. Sign in again.")
        end
      ensure
        Rails.logger = original_logger
      end

      lines = log.string.lines.grep(/invalid_staff_token/)
      expect(lines.size).to eq(2)
      expect(lines).to all(include('evil\\nI, [2026-12-11]'))
      expect(log.string.lines.grep(/staff signed in/)).to all(include("invalid_staff_token"))
    end

    it "returns 401 for cross-lane consumer tokens" do
      consumer_token = build_staff_jwt(sub: super_admin.clerk_user_id, mfa: true, lane: "consumer")
      get "/api/v1/admin/me", headers: auth_headers(consumer_token)

      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("invalid_staff_token")
    end

    it "returns 401 for cross-issuer and wrong-signing-key JWTs" do
      wrong_issuer_token = build_staff_jwt(
        sub: super_admin.clerk_user_id,
        mfa: true,
        iss: "https://consumer-clerk.example.test"
      )
      get "/api/v1/admin/me", headers: auth_headers(wrong_issuer_token)
      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("invalid_staff_token")

      rogue_key = OpenSSL::PKey::RSA.generate(2048)
      wrong_key_token = build_staff_jwt(
        sub: super_admin.clerk_user_id,
        mfa: true,
        signing_key: rogue_key
      )
      get "/api/v1/admin/me", headers: auth_headers(wrong_key_token)
      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("invalid_staff_token")
    end

    it "returns 401 when required claims are missing or azp does not identify the configured admin app" do
      missing_iat_token = build_staff_jwt(sub: super_admin.clerk_user_id, mfa: true, iat: nil)
      get "/api/v1/admin/me", headers: auth_headers(missing_iat_token)
      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("invalid_staff_token")

      allow(ENV).to receive(:[]).with("ADMIN_APP_URL").and_return("https://admin-ambros.shimizu-technology.com/")
      allow(ENV).to receive(:[]).with("ALLOWED_ORIGINS").and_return("https://public.example.test")
      get "/api/v1/admin/me", headers: auth_headers(build_staff_jwt(sub: super_admin.clerk_user_id, mfa: true))
      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("invalid_staff_token")

      bad_azp_token = build_staff_jwt(
        sub: super_admin.clerk_user_id,
        mfa: true,
        extra: { "azp" => "https://public.example.test" }
      )
      get "/api/v1/admin/me", headers: auth_headers(bad_azp_token)
      expect(response).to have_http_status(:unauthorized)
      expect(response.parsed_body["code"]).to eq("invalid_staff_token")

      good_azp_token = build_staff_jwt(
        sub: super_admin.clerk_user_id,
        mfa: true,
        extra: { "azp" => "https://admin-ambros.shimizu-technology.com" }
      )
      get "/api/v1/admin/me", headers: auth_headers(good_azp_token)
      expect(response).to have_http_status(:ok)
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
      LegacyStaffRoles.assign!(invited, "marketing")

      token = build_staff_jwt(sub: "user_new_hire_clerk", email: "new-hire@example.test", email_verified: true)
      get "/api/v1/admin/me", headers: auth_headers(token)

      expect(response).to have_http_status(:ok)
      expect(invited.reload.clerk_user_id).to eq("user_new_hire_clerk")
    end

    it "refuses invite binding with 403 when email_verified is missing or false" do
      invited = StaffUser.create!(email: "unverified-hire@example.test", full_name: "Synthetic Unverified Hire")
      LegacyStaffRoles.assign!(invited, "marketing")

      missing_claim_token = build_staff_jwt(sub: "user_unverified_1", email: "unverified-hire@example.test")
      get "/api/v1/admin/me", headers: auth_headers(missing_claim_token)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_not_invited")
      expect(invited.reload.clerk_user_id).to be_nil

      false_claim_token = build_staff_jwt(sub: "user_unverified_2", email: "unverified-hire@example.test", email_verified: false)
      get "/api/v1/admin/me", headers: auth_headers(false_claim_token)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_not_invited")
      expect(invited.reload.clerk_user_id).to be_nil
    end
  end

  describe "server-side MFA enforcement for super_admin and hr_manager (switch on)" do
    before { require_staff_mfa! }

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

    it "still returns 403 staff_mfa_required when DB mfa_verified_at is set but session JWT lacks MFA" do
      super_admin.update!(mfa_verified_at: 1.day.ago)
      hr_manager.update!(mfa_verified_at: 1.day.ago)

      sa_unverified = build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 0, -1 ])
      get "/api/v1/admin/me", headers: auth_headers(sa_unverified)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")

      hr_unverified = build_staff_jwt(sub: hr_manager.clerk_user_id)
      get "/api/v1/admin/me", headers: auth_headers(hr_unverified)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
    end

    it "treats fva as final (never falls through to amr) and rejects single-factor amr values" do
      fva_unverified_with_amr = build_staff_jwt(
        sub: super_admin.clerk_user_id,
        fva: [ 0, -1 ],
        amr: [ "mfa" ]
      )
      get "/api/v1/admin/me", headers: auth_headers(fva_unverified_with_amr)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")

      otp_only_amr = build_staff_jwt(sub: hr_manager.clerk_user_id, amr: [ "otp" ])
      get "/api/v1/admin/me", headers: auth_headers(otp_only_amr)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
    end

    it "allows super_admin and hr_manager when JWT has valid fva or amr MFA claim" do
      sa_token = build_staff_jwt(sub: super_admin.clerk_user_id, fva: [ 2, 1 ])
      get "/api/v1/admin/me", headers: auth_headers(sa_token)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["mfa_verified"]).to be(true)

      hr_token = build_staff_jwt(sub: hr_manager.clerk_user_id, amr: [ "pwd", "mfa" ])
      get "/api/v1/admin/me", headers: auth_headers(hr_token)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["permitted_sections"]).to include("careers", "applications")
      expect(response.parsed_body["permitted_sections"]).not_to include("staff", "audit_logs", "brands")
    end

    it "treats island applicant access as sensitive while pickup access stays unchanged" do
      get "/api/v1/admin/me", headers: auth_headers(build_staff_jwt(sub: branch_manager.clerk_user_id))
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      get "/api/v1/admin/me", headers: auth_headers(build_staff_jwt(sub: rewards_ops_user.clerk_user_id))
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["mfa_required"]).to be(false)
    end

    it "asks marketing for two-step sign-in: they hold Rewards QR batches, sensitive since slice Q6" do
      get "/api/v1/admin/me", headers: auth_headers(build_staff_jwt(sub: marketing_user.clerk_user_id))
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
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
             role_assignments: [ { role_slug: "pickup-staff", pickup_store_id: store.id } ]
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
              role_assignments: [ { role_slug: "island-manager", branch_id: guam.id } ]
            },
            as: :json,
            headers: sa_headers

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("staff_user", "roles", 0, "role_slug")).to eq("island-manager")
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

    it "rejects an Owner assignment with a branch or store scope with 422" do
      post "/api/v1/admin/staff_users",
           params: {
             email: "bad-scope@example.test",
             full_name: "Bad Scope User",
             role_assignments: [ { role_slug: "owner", branch_id: guam.id } ]
           },
           as: :json,
           headers: sa_headers

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("owner_scope_invalid")
    end

    # Spec §3a: self-changes are refused with 403 before the last-Owner invariant (422) is
    # reached, so a sequential HTTP request can never hit the invariant.
    it "refuses self-deactivation and changing your own assignments with 403" do
      post "/api/v1/admin/staff_users/#{super_admin.id}/deactivate", headers: sa_headers
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("cannot_change_own_access")

      patch "/api/v1/admin/staff_users/#{super_admin.id}",
            params: { role_assignments: [ { role_slug: "ambros-site-editor" } ] },
            as: :json,
            headers: sa_headers
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("cannot_change_own_access")
      expect(super_admin.reload.active_owner?).to be(true)
    end

    it "dispatches Clerk invitations via ClerkInvitationClient when CLERK_SECRET_KEY is configured and returns 502 on upstream failure" do
      allow(ENV).to receive(:[]).with("CLERK_SECRET_KEY").and_return("synthetic-clerk-secret-placeholder")

      ok_response = instance_double(
        Net::HTTPOK,
        code: "200",
        body: JSON.generate({ id: "inv_synthetic_123", status: "pending", url: "https://accounts.example.test/sign-up" })
      )
      allow(ok_response).to receive(:is_a?).with(Net::HTTPSuccess).and_return(true)

      http_double = instance_double(Net::HTTP)
      allow(http_double).to receive(:use_ssl=)
      allow(http_double).to receive(:open_timeout=)
      allow(http_double).to receive(:read_timeout=)
      allow(http_double).to receive(:request).and_return(ok_response)
      allow(Net::HTTP).to receive(:new).with("api.clerk.com", 443).and_return(http_double)

      post "/api/v1/admin/staff_users",
           params: {
             email: "clerk-invited@example.test",
             full_name: "Synthetic Clerk Invited",
             role_assignments: [ { role_slug: "ambros-site-editor" } ]
           },
           as: :json,
           headers: sa_headers

      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("staff_user", "clerk_invitation_id")).to eq("inv_synthetic_123")

      # Upstream Clerk rejection returns 502 and rolls back staff creation
      fail_response = instance_double(
        Net::HTTPUnprocessableEntity,
        code: "422",
        body: JSON.generate({ errors: [ { message: "duplicate invitation" } ] })
      )
      allow(fail_response).to receive(:is_a?).with(Net::HTTPSuccess).and_return(false)
      allow(http_double).to receive(:request).and_return(fail_response)

      expect do
        post "/api/v1/admin/staff_users",
             params: {
               email: "clerk-rejected@example.test",
               full_name: "Synthetic Clerk Rejected",
               role_assignments: [ { role_slug: "ambros-site-editor" } ]
             },
             as: :json,
             headers: sa_headers
      end.not_to change(StaffUser, :count)

      expect(response).to have_http_status(:bad_gateway)
      expect(response.parsed_body["code"]).to eq("clerk_invitation_failed")
      # Staff read a plain sentence without upstream details.
      expect(response.parsed_body["message"]).to eq("We couldn't send the invite just now. Wait a minute and try again.")
      expect(response.parsed_body["message"]).not_to match(/Clerk|HTTP|\d{3}/)
    end

    it "answers a mistyped email that Clerk rejects (422 is invalid) with a plain 422 and leaves nothing behind" do
      allow(ENV).to receive(:[]).with("CLERK_SECRET_KEY").and_return("synthetic-clerk-secret-placeholder")

      invalid_response = instance_double(
        Net::HTTPUnprocessableEntity,
        code: "422",
        body: JSON.generate(
          {
            errors: [
              {
                message: "is invalid",
                long_message: "email_address must be a valid email address.",
                code: "form_param_format_invalid",
                meta: { param_name: "email_address" }
              }
            ]
          }
        )
      )
      allow(invalid_response).to receive(:is_a?).with(Net::HTTPSuccess).and_return(false)
      http_double = instance_double(Net::HTTP)
      allow(http_double).to receive(:use_ssl=)
      allow(http_double).to receive(:open_timeout=)
      allow(http_double).to receive(:read_timeout=)
      allow(http_double).to receive(:request).and_return(invalid_response)
      expect(Rails.logger).to receive(:warn).with("[StaffUsers] Staff invite failed status=422 code=form_param_format_invalid")
      allow(Net::HTTP).to receive(:new).with("api.clerk.com", 443).and_return(http_double)

      expect do
        post "/api/v1/admin/staff_users",
             params: {
               email: "synthetic-typo@exmaple.test",
               full_name: "Synthetic Typo",
               role_assignments: [ { role_slug: "ambros-site-editor" } ]
             },
             as: :json,
             headers: sa_headers
      end.not_to change(StaffUser, :count)

      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("invite_email_invalid")
      expect(response.parsed_body["message"]).to eq("That email address doesn't look right. Check it for typos.")
      expect(response.parsed_body["message"]).not_to match(/Clerk|HTTP|422/)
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
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.primary_role} on GET staff_users"

        post "/api/v1/admin/staff_users",
             params: { email: "blocked@example.test", full_name: "Blocked", role_assignments: [ { role_slug: "ambros-site-editor" } ] },
             as: :json,
             headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.primary_role} on POST staff_users"

        patch "/api/v1/admin/staff_users/#{marketing_user.id}",
              params: { full_name: "Blocked" },
              as: :json,
              headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.primary_role} on PATCH staff_users"

        post "/api/v1/admin/staff_users/#{marketing_user.id}/resend_invite", headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.primary_role} on resend_invite"

        post "/api/v1/admin/staff_users/#{marketing_user.id}/deactivate", headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.primary_role} on deactivate"

        get "/api/v1/admin/audit_logs", headers: headers
        expect(response).to have_http_status(:forbidden), "Expected 403 for #{user.primary_role} on GET audit_logs"
      end
    end
  end
end
