require "rails_helper"

# Slice SI1: /admin/me tells the admin to show the welcome card until the person closes it
# (POST me/welcome_seen), and names who they can ask for help: the Owner who invited them while
# still an active Owner, or another active Owner.
RSpec.describe "Admin me: first sign-in and help contact", type: :request do
  before { configure_test_clerk_jwks! }

  def me_as(headers)
    get "/api/v1/admin/me", headers: headers
    expect(response).to have_http_status(:ok)
    response.parsed_body
  end

  def invitee_for(owner)
    invitee = StaffUser.create!(email: "first-visit-#{SecureRandom.hex(3)}@example.test", full_name: "Synthetic Newcomer",
                                invited_at: 1.hour.ago, invited_by: owner)
    invitee.staff_role_assignments.create!(staff_role: StaffRoleDefaults.role!("inquiries-desk"))
    invitee
  end

  describe "first_sign_in" do
    it "stays true across overlapping and retried reads until the card is closed, then is false" do
      invitee = invitee_for(staff_with_roles!("owner"))
      token = build_staff_jwt(sub: "user_first_visit_#{SecureRandom.hex(3)}", email: invitee.email, email_verified: true)

      # Two tabs (or StrictMode's double load, or a retry after a dropped response).
      expect(me_as(auth_headers(token))["first_sign_in"]).to be(true)
      expect(me_as(auth_headers(token))["first_sign_in"]).to be(true)
      expect(invitee.reload.welcomed_at).to be_nil

      post "/api/v1/admin/me/welcome_seen", headers: auth_headers(token)
      expect(response).to have_http_status(:no_content)
      expect(invitee.reload.welcomed_at).to be_present
      expect(me_as(auth_headers(token))["first_sign_in"]).to be(false)

      # Closing it again changes nothing.
      seen_at = invitee.welcomed_at
      post "/api/v1/admin/me/welcome_seen", headers: auth_headers(token)
      expect(response).to have_http_status(:no_content)
      expect(invitee.reload.welcomed_at).to eq(seen_at)
    end

    it "isn't used up when two-step sign-in stops the request" do
      require_staff_mfa!
      staff = staff_with_roles!("owner")
      get "/api/v1/admin/me", headers: staff_headers(staff, mfa: false)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      post "/api/v1/admin/me/welcome_seen", headers: staff_headers(staff, mfa: false)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      expect(staff.reload.welcomed_at).to be_nil

      expect(me_as(staff_headers(staff, mfa: true))["first_sign_in"]).to be(true)
    end

    it "takes no time from the client: the server stamps its own" do
      staff = staff_with_roles!("read-only")
      freeze_time do
        post "/api/v1/admin/me/welcome_seen", headers: staff_headers(staff),
                                              params: { welcomed_at: "2001-01-01T00:00:00Z",
                                                        staff_user: { welcomed_at: "2001-01-01T00:00:00Z" } },
                                              as: :json
        expect(response).to have_http_status(:no_content)
        expect(staff.reload.welcomed_at).to eq(Time.current)
      end
    end

    it "refuses closing the card without a sign-in" do
      post "/api/v1/admin/me/welcome_seen"
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "help_contact" do
    before { StaffUser.where.not(clerk_user_id: nil).update_all(deactivated_at: Time.current) }

    it "names the inviting Owner" do
      owner = staff_with_roles!("owner")
      staff_with_roles!("owner") # another Owner, not the one asked
      staff = staff_with_roles!("read-only")
      staff.update!(invited_by: owner)
      expect(me_as(staff_headers(staff))["help_contact"]).to eq("name" => owner.full_name, "email" => owner.email)
    end

    it "skips an inviter who is no longer an Owner, and one who is turned off" do
      demoted = staff_with_roles!("hr")
      other_owner = staff_with_roles!("owner")
      staff = staff_with_roles!("read-only")
      staff.update!(invited_by: demoted)
      expect(me_as(staff_headers(staff))["help_contact"]).to eq("name" => other_owner.full_name, "email" => other_owner.email)

      gone = staff_with_roles!("owner", deactivated: true)
      staff.update!(invited_by: gone)
      expect(me_as(staff_headers(staff))["help_contact"]).to eq("name" => other_owner.full_name, "email" => other_owner.email)
    end

    it "names nobody for a lone Owner" do
      owner = staff_with_roles!("owner")
      expect(me_as(staff_headers(owner))["help_contact"]).to be_nil
    end
  end
end
