require "rails_helper"

# Slice N1a: the Owner-only "Who gets emails" screen. Only an Owner reads or changes it; adding
# refuses personal and malformed addresses in plain words; add and remove are in the Activity log
# without the address; "Send a test" sends one email now; the Overview counts failed alerts.
RSpec.describe "Admin notification recipients", type: :request do
  let!(:guam) { Branch.create!(slug: "anr-guam", name: "ANR Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:owner) { staff_with_roles!("owner") }
  let(:path) { "/api/v1/admin/notification_recipients" }
  let(:sent) { [] }

  before do
    configure_test_clerk_jwks!
    StaffAlertEmail.custom_sender = ->(envelope) { sent << envelope; { status: "delivered" } }
  end

  def json(user)
    staff_headers(user).merge("Content-Type" => "application/json", "Accept" => "application/json")
  end

  def add!(attrs = nil, user: owner, **fields)
    post path, params: (attrs || fields).to_json, headers: json(user)
  end

  describe "permissions" do
    it "answers 403 to everyone but an Owner, on every action, and 401 without sign-in" do
      row = NotificationRecipient.create!(alert_kind: "new_application", email: "hr@ambros.example.test")
      [ staff_with_roles!("hr"), staff_with_roles!("inquiries-desk"), staff_with_roles!("read-only"),
        staff_with_roles!([ "island-manager", { branch: guam } ]) ].each do |user|
        get path, headers: json(user)
        expect(response).to have_http_status(:forbidden)
        expect(response.parsed_body["code"]).to eq("owner_required")
        add!({ alert_kind: "new_application", email: "x@ambros.example.test" }, user: user)
        expect(response).to have_http_status(:forbidden)
        delete "#{path}/#{row.id}", headers: json(user)
        expect(response).to have_http_status(:forbidden)
        post "#{path}/#{row.id}/send_test", headers: json(user)
        expect(response).to have_http_status(:forbidden)
      end
      expect(NotificationRecipient.count).to eq(1)
      expect(sent).to be_empty

      get path
      expect(response).to have_http_status(:unauthorized)
    end

    it "shows the screen in the Owner's sections only" do
      get "/api/v1/admin/me", headers: json(owner)
      expect(response.parsed_body["permitted_sections"]).to include("notifications")
      get "/api/v1/admin/me", headers: json(staff_with_roles!("hr"))
      expect(response.parsed_body["permitted_sections"]).not_to include("notifications")
    end
  end

  describe "listing" do
    it "returns the recipients, islands, teams, recent problems and whether this is the test site" do
      NotificationRecipient.create!(alert_kind: "new_inquiry", team: "events_orders", branch: guam, email: "events@ambros.example.test")
      inquiry = Inquiry.create!(kind: "general", branch: guam, contact_name: "Synthetic", contact_email: "s@example.test", message: "Synthetic")
      failed = NotificationDelivery.create!(alert_kind: "new_inquiry", subject_type: "Inquiry", subject_id: inquiry.id,
                                            reference: inquiry.public_reference, branch: guam, status: "failed", error_code: "no_recipient")
      NotificationDelivery.create!(alert_kind: "new_inquiry", subject_type: "Inquiry", subject_id: inquiry.id,
                                   status: "delivered", delivered_at: Time.current)

      get path, headers: json(owner)
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body["recipients"]).to contain_exactly(
        hash_including("alert_kind" => "new_inquiry", "team" => "events_orders", "team_label" => "Events & Sponsorships (bulk orders)",
                       "branch_id" => guam.id, "branch_name" => "ANR Guam", "email" => "events@ambros.example.test")
      )
      expect(body["teams"].map { |t| t["key"] }).to eq(Inquiry::TEAM_LABELS.keys)
      expect(body["teams"].pluck("label")).to include("Events & Sponsorships (bulk orders)", "Events & Sponsorships (sponsorship requests)")
      expect(body["branches"].map { |b| b["name"] }).to include("ANR Guam")
      expect(body["problems"]).to contain_exactly(
        hash_including("id" => failed.id, "subject_id" => inquiry.id, "reference" => inquiry.public_reference,
                       "branch_name" => "ANR Guam", "problem_code" => "no_recipient",
                       "problem" => NotificationDelivery::PROBLEM_WORDS["no_recipient"])
      )
      expect(body["last_delivered_at"].keys).to eq([ "new_inquiry" ])
      expect(body["test_site"]).to be(true)
      expect(response.headers["Cache-Control"]).to include("no-store")
    end
  end

  describe "where emails go now" do
    def route_row(kind, branch)
      get path, headers: json(owner)
      response.parsed_body.dig("routes", kind).find { |r| r["branch_id"] == branch.id }
    end

    it "is the real routing, one row per active island, with the reason in words" do
      inactive = Branch.create!(slug: "anr-closed", name: "ANR Closed", territory_code: "PW", timezone: "Pacific/Palau", active: false)
      guam.update!(contact_email: "guam-desk@ambros.example.test")

      row = route_row("new_application", guam)
      expect(row["groups"]).to eq([ { "teams" => [], "addresses" => [ "guam-desk@ambros.example.test" ], "source" => "island_contact",
                                      "reason" => "The island's contact email (from the Islands screen)" } ])
      get path, headers: json(owner)
      expect(response.parsed_body.dig("routes", "new_application").map { |r| r["branch_id"] }).not_to include(inactive.id)
      expect(response.parsed_body["branches"].map { |b| b["id"] }).not_to include(inactive.id)

      # An every-island row beats the island email for applications ...
      NotificationRecipient.create!(alert_kind: "new_application", email: "hr@ambros.example.test")
      expect(route_row("new_application", guam)["groups"].first).to include("source" => "every_island", "addresses" => [ "hr@ambros.example.test" ])

      # ... but for inquiries the island email still beats the every-team, every-island default.
      NotificationRecipient.create!(alert_kind: "new_inquiry", email: "default@ambros.example.test")
      expect(route_row("new_inquiry", guam)["groups"]).to eq([
        { "teams" => [], "addresses" => [ "guam-desk@ambros.example.test" ], "source" => "island_contact",
          "reason" => "The island's contact email (from the Islands screen)" }
      ])

      # One team set on its own splits that team out.
      NotificationRecipient.create!(alert_kind: "new_inquiry", team: "sales_accounts", email: "sales@ambros.example.test")
      groups = route_row("new_inquiry", guam)["groups"]
      expect(groups.find { |g| g["teams"] == [ "New Accounts" ] })
        .to include("addresses" => [ "sales@ambros.example.test" ], "reason" => "Set for this team on every island")
      expect(groups.find { |g| g["teams"].size == 4 }).to include("source" => "island_contact")
    end

    it "says plainly when nobody would get it, and why" do
      row = route_row("new_application", guam)
      expect(row["groups"]).to eq([ { "teams" => [], "addresses" => [], "source" => "nobody",
                                      "reason" => "Nobody, so this email won't be sent" } ])

      guam.update_column(:contact_email, "hr@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}")
      expect(route_row("new_application", guam)["groups"].first["reason"]).to include("personal one")
    end
  end

  describe "adding and removing" do
    it "adds a work address for a team and island, encrypted at rest, and logs it without the address" do
      add!(alert_kind: "new_inquiry", team: "sales_accounts", branch_id: guam.id, email: " Sales@Ambros.Example.test ")
      expect(response).to have_http_status(:created)
      row = NotificationRecipient.find(response.parsed_body.dig("recipient", "id"))
      expect(row).to have_attributes(email: "sales@ambros.example.test", team: "sales_accounts", branch_id: guam.id,
                                     created_by_staff_user_id: owner.id)
      raw = ActiveRecord::Base.connection.select_value("SELECT email FROM notification_recipients WHERE id = #{row.id}")
      expect(raw).not_to include("sales@ambros.example.test")

      log = AuditLog.order(:id).last
      expect(log.action).to eq("notification_recipient.added")
      expect(log.metadata_json).to include("alert_kind" => "new_inquiry", "team" => "sales_accounts", "branch_id" => guam.id)
      expect(log.metadata_json.to_json).not_to include("ambros.example.test")
      sentence = AuditLogPresenter.present([ log ]).first[:summary]
      expect(sentence.to_s).to include("the new inquiry emails (New Accounts, ANR Guam)")
    end

    it "ignores a team on application emails and treats a blank island as every island" do
      add!(alert_kind: "new_application", team: "sales_accounts", branch_id: "", email: "hr@ambros.example.test")
      expect(response).to have_http_status(:created)
      expect(NotificationRecipient.last).to have_attributes(team: nil, branch_id: nil)
    end

    {
      "a personal address" => [ { email: "someone@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}" }, /work address/ ],
      "a malformed address" => [ { email: "not-an-email" }, /doesn't look like an email/ ],
      "a missing address" => [ { email: "" }, /is needed/ ],
      "an unknown alert" => [ { alert_kind: "daily_digest" }, /isn't an alert we send/ ],
      "an unknown team" => [ { team: "warehouse" }, /isn't one of the inquiry teams/ ],
      "an unknown island" => [ { branch_id: 999_999 }, /Choose an island/ ]
    }.each do |label, (override, message)|
      it "refuses #{label} in plain words" do
        add!({ alert_kind: "new_inquiry", email: "desk@ambros.example.test" }.merge(override))
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["message"]).to match(message)
        expect(NotificationRecipient.count).to eq(0)
      end
    end

    it "refuses the same address twice for the same email" do
      2.times { add!(alert_kind: "new_application", branch_id: guam.id, email: "hr@ambros.example.test") }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("already gets this email")
      add!(alert_kind: "new_application", email: "hr@ambros.example.test")
      expect(response).to have_http_status(:created)
    end

    it "answers 422 in plain words when the unique index catches a duplicate" do
      allow_any_instance_of(NotificationRecipient).to receive(:save).and_raise(ActiveRecord::RecordNotUnique)
      add!(alert_kind: "new_application", email: "hr@ambros.example.test")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("That email already gets this alert.")
      expect(AuditLog.where(action: "notification_recipient.added")).to be_empty
    end

    it "rolls the add back if the audit entry can't be written" do
      allow(AuditLog).to receive(:record!).and_raise(ActiveRecord::StatementInvalid)
      expect { add!(alert_kind: "new_application", email: "hr@ambros.example.test") }.to raise_error(ActiveRecord::StatementInvalid)
      expect(NotificationRecipient.count).to eq(0)
    end

    it "removes a recipient and logs it" do
      row = NotificationRecipient.create!(alert_kind: "new_application", branch: guam, email: "hr@ambros.example.test")
      delete "#{path}/#{row.id}", headers: json(owner)
      expect(response).to have_http_status(:no_content)
      expect(NotificationRecipient.exists?(row.id)).to be(false)
      expect(AuditLog.order(:id).last).to have_attributes(action: "notification_recipient.removed", target_id: row.id.to_s)

      delete "#{path}/#{row.id}", headers: json(owner)
      expect(response).to have_http_status(:not_found)
    end
  end

  describe "send a test" do
    let!(:row) { NotificationRecipient.create!(alert_kind: "new_application", branch: guam, email: "hr@ambros.example.test") }

    it "sends one email now and says whether it went to the test inbox" do
      post "#{path}/#{row.id}/send_test", headers: json(owner)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to eq("sent" => true, "test_site" => true)
      expect(sent.size).to eq(1)
      expect(sent.first[:subject]).to include("Test email from Ambros Staff Admin")
      log = AuditLog.order(:id).last
      expect(log).to have_attributes(action: "notification_recipient.test_sent", target_id: row.id.to_s)
      expect(log.metadata_json).to include("alert_kind" => "new_application", "sent" => true)
      expect(log.metadata_json.to_json).not_to include("ambros.example.test")
    end

    it "is limited to 5 tests per 10 minutes from one connection" do
      original = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      begin
        headers = json(owner).merge("REMOTE_ADDR" => "203.0.113.90")
        5.times do
          post "#{path}/#{row.id}/send_test", headers: headers
          expect(response).to have_http_status(:ok)
        end
        # Any format suffix counts against the same limit.
        [ "", ".json", ".xml/" ].each do |suffix|
          post "#{path}/#{row.id}/send_test#{suffix}", headers: headers
          expect(response).to have_http_status(:too_many_requests), "send_test#{suffix} answered #{response.status}"
        end
        expect(sent.size).to eq(5)
      ensure
        Rack::Attack.cache.store = original
      end
    end

    it "explains a failure in plain words" do
      StaffAlertEmail.custom_sender = ->(_e) { { status: "rejected_http_422" } }
      post "#{path}/#{row.id}/send_test", headers: json(owner)
      expect(response).to have_http_status(:bad_gateway)
      expect(response.parsed_body["message"]).to eq(NotificationDelivery::PROBLEM_WORDS["provider_rejected"])
    end
  end

  describe "Overview" do
    it "counts failed and stuck alerts from the last week for the Owner only" do
      base = { alert_kind: "new_application", subject_type: "JobApplication", subject_id: 1 }
      NotificationDelivery.create!(base.merge(status: "failed", error_code: "no_recipient"))
      NotificationDelivery.create!(base.merge(status: "queued", created_at: 2.hours.ago))
      NotificationDelivery.create!(base.merge(status: "queued"))
      NotificationDelivery.create!(base.merge(status: "failed", error_code: "no_recipient", created_at: 9.days.ago))
      NotificationDelivery.create!(base.merge(status: "delivered"))

      get "/api/v1/admin/overview", headers: json(owner)
      expect(response.parsed_body.dig("counts", "failed_alerts")).to eq(2)
      get "/api/v1/admin/overview", headers: json(staff_with_roles!("hr"))
      expect(response.parsed_body["counts"]).not_to have_key("failed_alerts")
    end
  end
end
