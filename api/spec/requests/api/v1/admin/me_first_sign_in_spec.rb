require "rails_helper"

# Slice SI1: /admin/me tells the admin to show the welcome card on a person's first visit only,
# and names who they can ask for help (the Owner who invited them, or another active Owner).
RSpec.describe "Admin me: first sign-in and help contact", type: :request do
  before { configure_test_clerk_jwks! }

  def me_as(headers)
    get "/api/v1/admin/me", headers: headers
    expect(response).to have_http_status(:ok)
    response.parsed_body
  end

  it "answers first_sign_in true once, when an invite is first used, then false" do
    owner = staff_with_roles!("owner")
    invitee = StaffUser.create!(email: "first-visit-#{SecureRandom.hex(3)}@example.test", full_name: "Synthetic Newcomer",
                                invited_at: 1.hour.ago, invited_by: owner)
    invitee.staff_role_assignments.create!(staff_role: StaffRoleDefaults.role!("inquiries-desk"))
    token = build_staff_jwt(sub: "user_first_visit_#{SecureRandom.hex(3)}", email: invitee.email, email_verified: true)

    first = me_as(auth_headers(token))
    expect(first["first_sign_in"]).to be(true)
    expect(first["help_contact"]).to eq("name" => owner.full_name, "email" => owner.email)
    expect(invitee.reload.welcomed_at).to be_present

    expect(me_as(auth_headers(token))["first_sign_in"]).to be(false)
  end

  it "doesn't welcome someone who was already welcomed" do
    staff = staff_with_roles!("read-only")
    staff.update!(welcomed_at: 2.days.ago)
    expect(me_as(staff_headers(staff))["first_sign_in"]).to be(false)
  end

  it "falls back to another active Owner when the inviter is gone, and names nobody for a lone Owner" do
    StaffUser.where.not(clerk_user_id: nil).update_all(deactivated_at: Time.current)
    inviter = staff_with_roles!("owner")
    staff = staff_with_roles!("read-only")
    staff.update!(invited_by: inviter)
    other_owner = staff_with_roles!("owner")
    inviter.update!(deactivated_at: Time.current)

    expect(me_as(staff_headers(staff))["help_contact"]).to eq("name" => other_owner.full_name, "email" => other_owner.email)
    expect(me_as(staff_headers(other_owner))["help_contact"]).to be_nil
  end
end
