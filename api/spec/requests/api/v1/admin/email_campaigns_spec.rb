require "rails_helper"

# Slice N4: the Member emails screen's API. Permissions are checked on the server (current.campaigns
# view/manage, current.campaign_approvals), the approval rules hold, imported lists keep no phone or
# email, and every change is in the activity log without any member's details.
RSpec.describe "Admin email campaigns and member lists", type: :request do
  let!(:owner) { staff_with_roles!("owner") }
  let!(:writer) { staff_with_roles!(custom_role!("Spec campaign writer #{SecureRandom.hex(3)}", "current.campaigns" => "manage")) }
  let!(:approver) do
    staff_with_roles!(custom_role!("Spec campaign approver #{SecureRandom.hex(3)}",
                                   "current.campaigns" => "view", "current.campaign_approvals" => "manage"))
  end
  let!(:writer_approver) do
    staff_with_roles!(custom_role!("Spec writer approver #{SecureRandom.hex(3)}",
                                   "current.campaigns" => "manage", "current.campaign_approvals" => "manage"))
  end
  let!(:viewer) { staff_with_roles!(custom_role!("Spec campaign viewer #{SecureRandom.hex(3)}", "current.campaigns" => "view")) }
  let!(:hr) { staff_with_roles!("hr") }

  before do
    configure_test_clerk_jwks!
    stub_env("EMAIL_DELIVERY_MODE" => nil, "RESEND_API_KEY" => "re_spec_key", "PLATFORM_MODE" => nil)
    Branch.find_by(slug: MemberEmail::HQ_SLUG)&.update_columns(address: "Sample address\nTamuning, Guam 96913")
  end

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")
  def body = response.parsed_body

  def create_campaign!(as: writer, segment: { kind: "all_opted_in" })
    post "/api/v1/admin/email_campaigns", headers: h(as),
                                          params: { subject: "Spec Summer Sips", preheader: "This weekend",
                                                    body_markdown: "**Hi** there", segment: segment }.to_json
    expect(response).to have_http_status(:created)
    EmailCampaign.find(body.dig("campaign", "id"))
  end

  def act!(campaign, action, as:, **params)
    post "/api/v1/admin/email_campaigns/#{campaign.id}/#{action}", headers: h(as), params: params.to_json
  end

  def logs(campaign) = AuditLog.where(target_type: "EmailCampaign", target_id: campaign.id.to_s)

  describe "access" do
    it "lets viewers read, refuses them changes, and refuses everyone without the permission" do
      campaign = create_campaign!
      get "/api/v1/admin/email_campaigns", headers: h(viewer)
      expect(response).to have_http_status(:ok)
      expect(response.headers["Cache-Control"]).to include("no-store")
      expect(body).to include("can_manage" => false, "can_approve" => false, "cap_days" => 3)
      expect(body["campaigns"].map { |c| c["id"] }).to include(campaign.id)

      patch "/api/v1/admin/email_campaigns/#{campaign.id}", headers: h(viewer), params: { subject: "Nope" }.to_json
      expect(response).to have_http_status(:forbidden)
      act!(campaign, :approve, as: viewer, lock_version: campaign.lock_version)
      expect(response).to have_http_status(:forbidden)
      get "/api/v1/admin/email_campaigns", headers: h(hr)
      expect(response).to have_http_status(:forbidden)
      expect(campaign.reload.subject).to eq("Spec Summer Sips")
    end

    it "makes both permissions sensitive and shows the Member emails screen to holders only" do
      expect(StaffPermissionCatalog.sensitive_keys).to include("current.campaigns", "current.campaign_approvals")
      expect(ability_for(viewer).permitted_sections).to include("messages")
      expect(ability_for(approver).permitted_sections).to include("messages")
      expect(ability_for(hr).permitted_sections).not_to include("messages")
    end
  end

  describe "approval" do
    it "goes draft → waiting → approved by a second person, then sends" do
      sent = capture_member_emails!
      email_member!(demo_phone(601), email: "fan601@example.test")
      campaign = create_campaign!
      act!(campaign, :submit, as: writer)
      expect(body.dig("campaign", "status")).to eq("awaiting_approval")

      act!(campaign, :approve, as: approver, lock_version: campaign.reload.lock_version)
      expect(response).to have_http_status(:ok)
      expect(body.dig("campaign", "status")).to eq("approved")

      act!(campaign, :send_now, as: writer)
      expect(response).to have_http_status(:ok)
      expect(body.dig("campaign", "status")).to eq("sending")
      perform_enqueued_jobs(only: EmailCampaignSendJob)
      expect(campaign.reload.status).to eq("sent")
      expect(sent.size).to eq(1)
      expect(logs(campaign).pluck(:action)).to include("email_campaign.created", "email_campaign.submitted",
                                                       "email_campaign.approved", "email_campaign.send_started",
                                                       "email_campaign.sent")
    end

    it "requires a second approver for authors including Owners" do
      campaign = create_campaign!(as: writer_approver)
      act!(campaign, :submit, as: writer_approver)
      act!(campaign, :approve, as: writer_approver, lock_version: campaign.reload.lock_version)
      expect(response).to have_http_status(:conflict)
      expect(body["code"]).to eq("own_campaign")
      expect(campaign.reload.status).to eq("awaiting_approval")

      marketing = staff_with_roles!("current-guam-marketing")
      [ approver, writer_approver ].each(&:deactivate!)
      own = create_campaign!(as: owner)
      act!(own, :submit, as: owner)
      act!(own, :approve, as: owner, lock_version: own.reload.lock_version)
      expect(body["code"]).to eq("own_campaign")
      act!(own, :approve, as: marketing, lock_version: own.reload.lock_version)
      expect(response).to have_http_status(:ok)
      expect(own.reload.approved_by_staff_user_id).to eq(marketing.id)
    end

    it "allows an Owner to approve only when no other active, signed-in approver exists" do
      StaffUser.where.not(id: owner.id).update_all(deactivated_at: Time.current)
      staff_with_roles!("current-guam-marketing", bound: false)
      branch = Branch.create!(slug: "spec-campaign", name: "Spec Guam", territory_code: "GU", timezone: "Pacific/Guam")
      staff_with_roles!([ "current-guam-marketing", { branch: branch } ])
      own = create_campaign!(as: owner)
      act!(own, :submit, as: owner)
      act!(own, :approve, as: owner, lock_version: own.reload.lock_version)
      expect(response).to have_http_status(:ok)
      expect(own.reload.approved_by_staff_user_id).to eq(owner.id)
    end

    it "refuses an approval of a version that changed since the approver looked" do
      campaign = create_campaign!
      act!(campaign, :submit, as: writer)
      seen = campaign.reload.lock_version
      patch "/api/v1/admin/email_campaigns/#{campaign.id}", headers: h(writer), params: { subject: "Spec changed" }.to_json
      act!(campaign, :submit, as: writer)
      act!(campaign, :approve, as: approver, lock_version: seen)
      expect(response).to have_http_status(:conflict)
      expect(body["code"]).to eq("changed_since")
    end

    it "sends an approved campaign back to draft when it's edited, and needs approval to send" do
      campaign = create_campaign!
      act!(campaign, :submit, as: writer)
      act!(campaign, :approve, as: approver, lock_version: campaign.reload.lock_version)
      patch "/api/v1/admin/email_campaigns/#{campaign.id}", headers: h(writer), params: { body_markdown: "New words" }.to_json
      expect(body.dig("campaign", "status")).to eq("draft")
      expect(campaign.reload.approved_by_staff_user_id).to be_nil
      act!(campaign, :send_now, as: writer)
      expect(response).to have_http_status(:conflict)
      expect(logs(campaign).where(action: "email_campaign.updated").last.metadata_json)
        .to include("back_to_draft" => true, "updated_fields" => [ "body_markdown" ])
    end

    it "refuses an edit made on an older copy" do
      campaign = create_campaign!
      stale = campaign.lock_version
      patch "/api/v1/admin/email_campaigns/#{campaign.id}", headers: h(writer),
                                                             params: { subject: "Spec first", lock_version: stale }.to_json
      expect(response).to have_http_status(:ok)
      patch "/api/v1/admin/email_campaigns/#{campaign.id}", headers: h(writer),
                                                             params: { subject: "Spec second", lock_version: stale }.to_json
      expect(response).to have_http_status(:conflict)
      expect(campaign.reload.subject).to eq("Spec first")
    end

    it "still sends when the drawing it was aimed at is removed after approval" do
      capture_member_emails!
      drawing = shop_item!(slug: "spec-camp-drawing", kind: "raffle", points: 5, stock: 1, draw_at: 1.day.from_now)
      campaign = create_campaign!(segment: { kind: "drawing_entrants", reward_item_id: drawing.id })
      act!(campaign, :submit, as: writer)
      act!(campaign, :approve, as: approver, lock_version: campaign.reload.lock_version)
      drawing.destroy!
      act!(campaign, :send_now, as: writer)
      expect(response).to have_http_status(:ok)
      perform_enqueued_jobs(only: EmailCampaignSendJob)
      expect(campaign.reload.status).to eq("sent")
    end

    it "lets an approver send it back to draft" do
      campaign = create_campaign!
      act!(campaign, :submit, as: writer)
      act!(campaign, :send_back, as: approver)
      expect(body.dig("campaign", "status")).to eq("draft")
    end

    it "schedules within 90 days, unschedules, and the due job starts it on time" do
      capture_member_emails!
      campaign = create_campaign!
      act!(campaign, :submit, as: writer)
      act!(campaign, :approve, as: approver, lock_version: campaign.reload.lock_version)
      act!(campaign, :schedule, as: writer, scheduled_for: 1.year.from_now.iso8601)
      expect(response).to have_http_status(:unprocessable_entity)
      at = 2.hours.from_now
      act!(campaign, :schedule, as: writer, scheduled_for: at.iso8601)
      expect(body.dig("campaign", "status")).to eq("scheduled")
      act!(campaign, :unschedule, as: writer)
      expect(body.dig("campaign", "status")).to eq("approved")
      act!(campaign, :schedule, as: writer, scheduled_for: at.iso8601)

      EmailCampaignDueJob.perform_now(now: at - 1.minute)
      expect(campaign.reload.status).to eq("scheduled")
      EmailCampaignDueJob.perform_now(now: at + 1.second)
      expect(campaign.reload.status).to eq("sending")
    end
  end

  describe "preview, audience and test send" do
    it "previews the email and the audience with masked member codes only" do
      fan = email_member!(demo_phone(602), email: "fan602@example.test")
      post "/api/v1/admin/email_campaigns/preview", headers: h(viewer),
                                                    params: { subject: "Spec", body_markdown: "**Hey** <b>x</b>" }.to_json
      expect(body["html"]).to include("<strong>Hey</strong>", "&lt;b&gt;", "Do not forward to anyone under 21")

      post "/api/v1/admin/email_campaigns/segment_preview", headers: h(viewer), params: { segment: { kind: "all_opted_in" } }.to_json
      expect(body).to include("count" => be >= 1, "eligible_count" => be >= 1)
      expect(body["sample"]).to include(fan.masked_reference)
      expect(response.body).not_to include("fan602", "671555", fan.public_reference)

      post "/api/v1/admin/email_campaigns/segment_preview", headers: h(viewer), params: { segment: { kind: "inactive", days: 0 } }.to_json
      expect(response).to have_http_status(:unprocessable_entity)
    end

    it "sends a test to the staff member's own email (the test inbox on the test site), and logs it" do
      sent = capture_member_emails!
      campaign = create_campaign!
      act!(campaign, :test_send, as: writer)
      expect(response).to have_http_status(:ok)
      expect(body).to include("sent" => true, "sandboxed" => true)
      expect(sent.sole[:subject]).to eq("[Test site] [Test] Spec Summer Sips")
      expect(logs(campaign).where(action: "email_campaign.test_sent").count).to eq(1)
      expect(logs(campaign).last.metadata_json.to_json).not_to include(writer.email)
    end
  end

  describe "member lists" do
    it "accepts a full-size multipart CSV including the extra request framing" do
      email_member!(demo_phone(603), email: "fan603@example.test")
      csv = "email,consent_source\nfan603@example.test,Sample".ljust(MemberListImport::MAX_BYTES)
      upload = Rack::Test::UploadedFile.new(StringIO.new(csv), "text/csv", original_filename: "members.csv")

      post "/api/v1/admin/member_lists", headers: staff_headers(writer), params: { name: "Spec upload", file: upload }
      expect(response).to have_http_status(:created)
      expect(body.dig("list", "matched_count")).to eq(1)
    end

    it "imports a CSV, keeping only matched members and their consent source" do
      fan = email_member!(demo_phone(603), email: "Fan603@Example.test")
      other = create_active_member!(demo_phone(604))
      csv = <<~CSV
        email,phone,consent_source
        fan603@example.test,,Night market sheet
        ,#{demo_phone(604)},Booth sign-up
        stranger@example.test,,Booth sign-up
        ,#{demo_phone(605)},
        ,,Booth sign-up
        fan603@example.test,,Again
      CSV
      post "/api/v1/admin/member_lists", headers: h(writer), params: { name: "Spec market", csv: csv }.to_json
      expect(response).to have_http_status(:created)
      list = MemberList.find(body.dig("list", "id"))
      expect(list.entries.pluck(:consumer_account_id, :consent_source))
        .to contain_exactly([ fan.id, "Night market sheet" ], [ other.id, "Booth sign-up" ])
      expect(list.refused_counts).to eq("not_a_member" => 1, "no_consent_source" => 1, "nothing_to_match" => 1, "duplicate" => 1)
      expect(MemberList.connection.select_all("SELECT * FROM member_lists WHERE id = #{list.id}").to_a.to_json)
        .not_to include("stranger", "fan603", "671555")

      log = AuditLog.where(action: "member_list.imported", target_id: list.id.to_s).sole
      expect(log.metadata_json.to_json).not_to include("stranger", "fan603", "671555")
      expect(log.metadata_json).to include("matched" => 2, "rows_total" => 6)
    end

    it "keeps the file's emails and phone numbers out of the log" do
      email_member!(demo_phone(606), email: "fan606@example.test")
      csv = "email,phone,consent_source\nlogged606@example.test,#{demo_phone(607)},Booth\n"
      log = capture_rails_log do
        post "/api/v1/admin/member_lists", headers: h(writer), params: { name: "Spec quiet", csv: csv }.to_json
      end
      expect(response).to have_http_status(:created)
      expect(log).not_to include("logged606", demo_phone(607).delete("+"), "671555")
    end

    it "refuses a file over 1 MB before reading it" do
      big = StringIO.new("x")
      def big.size = MemberListImport::MAX_BYTES + 1
      expect(big).not_to receive(:read)
      expect { MemberListImport.import!(name: "Spec big", csv: big, staff_user: writer) }
        .to raise_error(MemberListImport::Invalid, /too big/)
    end

    it "lets an approver with no campaigns permission see the lists, but not import or remove one" do
      approver_only = staff_with_roles!(custom_role!("Spec approver only #{SecureRandom.hex(3)}",
                                                     "current.campaign_approvals" => "manage"))
      expect(ability_for(approver_only).can?("current.campaigns", :view)).to be(false)
      list = MemberList.create!(name: "Spec approver sees", created_by_staff_user: writer)

      get "/api/v1/admin/member_lists", headers: h(approver_only)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["lists"].map { |l| l["id"] }).to include(list.id)
      expect(response.parsed_body["can_manage"]).to be(false)

      post "/api/v1/admin/member_lists", headers: h(approver_only), params: { name: "Spec", csv: "email,consent_source\n" }.to_json
      expect(response).to have_http_status(:forbidden)
      delete "/api/v1/admin/member_lists/#{list.id}", headers: h(approver_only)
      expect(response).to have_http_status(:forbidden)
      expect(MemberList.exists?(list.id)).to be(true)
    end

    it "refuses a file without the columns, and view-only staff" do
      post "/api/v1/admin/member_lists", headers: h(writer), params: { name: "Spec", csv: "a,b\n1,2\n" }.to_json
      expect(response).to have_http_status(:unprocessable_entity)
      post "/api/v1/admin/member_lists", headers: h(viewer), params: { name: "Spec", csv: "email,consent_source\n" }.to_json
      expect(response).to have_http_status(:forbidden)
    end

    it "won't remove a list a campaign still uses" do
      list = MemberList.create!(name: "Spec in use", created_by_staff_user: writer)
      create_campaign!(segment: { kind: "list", member_list_id: list.id })
      delete "/api/v1/admin/member_lists/#{list.id}", headers: h(writer)
      expect(response).to have_http_status(:conflict)
    end
  end

  it "words every campaign entry in the activity log" do
    campaign = create_campaign!
    act!(campaign, :submit, as: writer)
    entries = AuditLogPresenter.present(logs(campaign).order(:id))
    expect(entries.map { |e| e[:known_action] }).to all(be(true))
    expect(entries.map { |e| e[:area][:key] }.uniq).to eq([ "current" ])
    expect(entries.last[:summary]).to include("sent the member email “Spec Summer Sips” for approval")
  end
end
