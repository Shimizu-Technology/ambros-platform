require "rails_helper"

# The branded staff invite: Clerk creates the invitation with notify: false and the app sends its
# own email with Clerk's link through Resend, on invite and on resend.
RSpec.describe "Admin staff invite email", type: :request do
  let!(:owner) { staff_with_roles!("owner") }
  let(:owner_headers) { staff_headers(owner).merge("Content-Type" => "application/json", "Accept" => "application/json") }
  let(:invite_url) { "https://accounts.example.test/sign-up?__clerk_ticket=synthetic-ticket" }
  let(:expires_at_ms) { 30.days.from_now.to_i * 1000 }
  let(:clerk_requests) { [] }
  let(:resend_requests) { [] }
  let(:resend_status) { "200" }
  let(:resend_key) { "synthetic-resend-placeholder" }
  # The revoke call's outcome: an HTTP code, or an exception class to raise.
  let(:revoke_outcome) { "200" }
  let(:mode_env) { { "PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live" } }

  def http_response(code, body)
    klass = code == "200" ? Net::HTTPOK : Net::HTTPInternalServerError
    response = instance_double(klass, code: code, body: JSON.generate(body))
    allow(response).to receive(:is_a?).with(Net::HTTPSuccess).and_return(code == "200")
    response
  end

  def http_double(log, &responder)
    http = instance_double(Net::HTTP)
    allow(http).to receive(:use_ssl=)
    allow(http).to receive(:open_timeout=)
    allow(http).to receive(:read_timeout=)
    allow(http).to receive(:request) do |req|
      log << { path: req.path, body: JSON.parse(req.body.presence || "{}") }
      responder.call(req)
    end
    http
  end

  before do
    configure_test_clerk_jwks!
    allow(ENV).to receive(:[]).with("CLERK_SECRET_KEY").and_return("synthetic-clerk-secret-placeholder")
    allow(ENV).to receive(:[]).with("RESEND_API_KEY").and_return(resend_key)
    mode_env.each { |key, value| allow(ENV).to receive(:[]).with(key).and_return(value) }

    clerk = http_double(clerk_requests) do |req|
      if req.path.end_with?("/revoke")
        raise revoke_outcome, "synthetic" if revoke_outcome.is_a?(Class)

        http_response(revoke_outcome, { id: "inv_synthetic", status: "revoked" })
      else
        http_response("200", { id: "inv_synthetic_#{clerk_requests.size}", status: "pending", url: invite_url, expires_at: expires_at_ms })
      end
    end
    resend = http_double(resend_requests) { http_response(resend_status, { id: "re_synthetic" }) }
    allow(Net::HTTP).to receive(:new).with("api.clerk.com", 443).and_return(clerk)
    allow(Net::HTTP).to receive(:new).with("api.resend.com", 443).and_return(resend)
  end

  def invite!(email: "new-hire@example.test")
    post "/api/v1/admin/staff_users",
         params: { email: email, full_name: "Synthetic Hire", role_assignments: [ { role_slug: "hr" } ] }.to_json,
         headers: owner_headers
  end

  it "creates the Clerk invitation with notify: false and sends one branded email with Clerk's link" do
    invite!
    expect(response).to have_http_status(:created)

    expect(clerk_requests.size).to eq(1)
    expect(clerk_requests.first[:body]).to include("notify" => false, "email_address" => "new-hire@example.test",
                                                   "expires_in_days" => ClerkInvitationClient::EXPIRES_IN_DAYS)
    expect(resend_requests.size).to eq(1)
    mail = resend_requests.first[:body]
    expect(mail["to"]).to eq([ "new-hire@example.test" ])
    expect(mail["subject"]).to eq("You're invited to the Ambros staff site")
    expect(mail["from"]).to eq("Ambros Staff <noreply@shimizu-technology.com>")
    expect(mail["text"]).to include(invite_url, "This link works for 30 days")
    expect(mail["html"]).to include("Accept invitation", ERB::Util.html_escape(invite_url))
    expect(StaffUser.find_by(email: "new-hire@example.test").invited_at).to be_present
  end

  it "uses the same branded email when an invite is resent" do
    pending_person = staff_with_roles!("read-only", bound: false)
    post "/api/v1/admin/staff_users/#{pending_person.id}/resend_invite", headers: owner_headers

    expect(response).to have_http_status(:ok)
    expect(clerk_requests.first[:body]).to include("notify" => false)
    expect(resend_requests.size).to eq(1)
    expect(resend_requests.first[:body]).to include("to" => [ pending_person.email ],
                                                    "subject" => "You're invited to the Ambros staff site")
    expect(resend_requests.first[:body]["html"]).to include("Accept invitation")
  end

  context "when Resend refuses the email" do
    let(:resend_status) { "500" }

    it "revokes the Clerk invitation, removes the new person and lets the Owner simply try again" do
      expect { invite! }.not_to change(StaffUser, :count)

      expect(response).to have_http_status(:bad_gateway)
      expect(response.parsed_body["code"]).to eq("clerk_invitation_failed")
      expect(response.parsed_body["message"]).to eq("We couldn't send the invite just now. Wait a minute and try again.")
      expect(clerk_requests.map { |r| r[:path] }).to eq([ "/v1/invitations", "/v1/invitations/inv_synthetic_1/revoke" ])
      expect(AuditLog.where(action: "staff.invite_failed").last.metadata_json).to eq("resend" => false, "staff_record_removed" => true)

      # Nothing is left blocking a retry: the same email can be invited again once Resend is back.
      allow(Net::HTTP).to receive(:new).with("api.resend.com", 443)
                                       .and_return(http_double(resend_requests) { http_response("200", { id: "re_ok" }) })
      invite!
      expect(response).to have_http_status(:created)
    end

    [ [ "HTTP 500", "500" ], [ "a network error", Errno::EHOSTUNREACH ], [ "a broken pipe", Errno::EPIPE ] ].each do |label, outcome|
      context "and the revoke fails with #{label}" do
        let(:revoke_outcome) { outcome }

        it "still removes the new person and answers 502, so a retry is not blocked" do
          expect { invite! }.not_to change(StaffUser, :count)

          expect(response).to have_http_status(:bad_gateway)
          expect(response.parsed_body["code"]).to eq("clerk_invitation_failed")
          expect(clerk_requests.last[:path]).to end_with("/revoke")
          expect(AuditLog.where(action: "staff.invite_failed").last.metadata_json).to eq("resend" => false, "staff_record_removed" => true)
        end
      end
    end

    it "keeps a resend's person, revokes the new link and answers 502" do
      pending_person = staff_with_roles!("read-only", bound: false)
      post "/api/v1/admin/staff_users/#{pending_person.id}/resend_invite", headers: owner_headers

      expect(response).to have_http_status(:bad_gateway)
      expect(StaffUser.exists?(pending_person.id)).to be(true)
      expect(clerk_requests.last[:path]).to end_with("/revoke")
      expect(pending_person.reload.invited_at).to be_nil
    end
  end

  [ [ "no url", nil ], [ "a plain http url", "http://accounts.example.test/sign-up?__clerk_ticket=synthetic-ticket" ],
    [ "a url with userinfo", "https://evil@accounts.example.test/sign-up" ] ].each do |label, bad_url|
    context "when Clerk returns #{label}" do
      let(:invite_url) { bad_url }

      it "sends nothing, revokes the invitation, removes the new person and answers 502" do
        expect { invite! }.not_to change(StaffUser, :count)

        expect(response).to have_http_status(:bad_gateway)
        expect(resend_requests).to be_empty
        expect(clerk_requests.map { |r| r[:path] }).to eq([ "/v1/invitations", "/v1/invitations/inv_synthetic_1/revoke" ])
        expect(AuditLog.where(action: "staff.invite_failed").last.metadata_json).to eq("resend" => false, "staff_record_removed" => true)
      end
    end
  end

  it "cleans up the same way when building or sending the email raises unexpectedly" do
    allow(StaffInviteEmail).to receive(:deliver).and_raise(NoMethodError, "synthetic-pii invitee@example.test")
    log = StringIO.new
    logger = ActiveSupport::Logger.new(log)
    logger.level = Logger::ERROR
    allow(Rails).to receive(:logger).and_return(logger)

    expect { invite! }.not_to change(StaffUser, :count)
    expect(response).to have_http_status(:bad_gateway)
    expect(clerk_requests.last[:path]).to end_with("/revoke")
    expect(AuditLog.where(action: "staff.invite_failed").count).to eq(1)
    # The class is logged so the failure can be traced; the message, which may carry PII, is not.
    expect(log.string).to match(%r{Invite email raised staff_user=\d+ error=NoMethodError at=\S*app/controllers/api/v1/admin/staff_users_controller\.rb:\d+})
    expect(log.string).not_to include("synthetic-pii")
    expect(log.string).not_to include("invitee@example.test")
    expect(log.string).not_to include("new-hire@example.test")
  end

  context "when RESEND_API_KEY is missing where delivery is enforced" do
    let(:resend_key) { nil }

    before { allow(PlatformMode).to receive(:enforced?).and_return(true) }

    it "never answers 201 without an email: the invitation is revoked and the person removed" do
      expect { invite! }.not_to change(StaffUser, :count)

      expect(response).to have_http_status(:bad_gateway)
      expect(resend_requests).to be_empty
      expect(clerk_requests.last[:path]).to end_with("/revoke")
    end
  end

  context "on the preview test site" do
    let(:mode_env) { { "PLATFORM_MODE" => "preview", "EMAIL_DELIVERY_MODE" => "sandbox" } }

    it "sends to the real invitee (not the sandbox inbox) with a [Test site] subject" do
      invite!(email: "owner-test@example.test")

      expect(response).to have_http_status(:created)
      mail = resend_requests.first[:body]
      expect(mail["to"]).to eq([ "owner-test@example.test" ])
      expect(mail["subject"]).to eq("[Test site] You're invited to the Ambros staff site")
    end
  end
end
