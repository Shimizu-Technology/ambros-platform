require "rails_helper"

# Slice I1 (Inquiries rebuilt): search across every inquiry the person can see (not one page),
# the Mine / Unassigned / All tabs, the status and assignee rule, spam and closing outcomes, the
# append-only notes timeline, the audited handoff print, and the "given to you" email.
RSpec.describe "Admin inquiries rebuilt (slice I1)", type: :request do
  include ActiveJob::TestHelper

  LIVE_ENV = { "PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live",
               "ADMIN_APP_URL" => "https://admin.example.test" }.freeze
  PREVIEW_ENV = { "PLATFORM_MODE" => "preview", "EMAIL_DELIVERY_MODE" => "sandbox",
                  "ADMIN_APP_URL" => "https://admin.example.test" }.freeze

  let!(:guam) { Branch.create!(slug: "i1-guam", name: "I1 Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "i1-saipan", name: "I1 Saipan", territory_code: "MP", timezone: "Pacific/Guam") }
  let!(:owner) { staff_with_roles!("owner") }
  let!(:guam_desk) { staff_with_roles!([ "inquiries-desk", { branch: guam } ]) }
  let!(:saipan_manager) { staff_with_roles!([ "island-manager", { branch: saipan } ]) }

  before do
    configure_test_clerk_jwks!
    # Rows from db:seed would show up in every list; keep each example to its own inquiries.
    InquiryNote.delete_all
    Inquiry.delete_all
  end

  after { StaffAlertEmail.custom_sender = nil }

  def inquiry!(branch, name: "Synthetic Buyer", email: nil, phone: nil, org: nil, kind: "general", at: Time.current,
               **attrs)
    Inquiry.create!(kind: kind, branch: branch, contact_name: name,
                    contact_email: email || "buyer-#{SecureRandom.hex(4)}@example.test", contact_phone: phone,
                    organization_name: org, message: "Synthetic inquiry message.",
                    details_json: kind == "sponsorship" ? { "sponsorship_scope" => "league_or_major_event" } : {},
                    created_at: at, **attrs)
  end

  def list(user, query = "")
    get "/api/v1/admin/inquiries#{query.empty? ? "" : "?#{query}"}", headers: staff_headers(user)
    expect(response).to have_http_status(:ok)
    response.parsed_body
  end

  def patch_inquiry(user, inquiry, params)
    patch "/api/v1/admin/inquiries/#{inquiry.id}", params: { inquiry: params }, as: :json, headers: staff_headers(user)
  end

  def ids(body) = body["inquiries"].map { |i| i["id"] }

  it "audits each authorized list and detail read once without storing search text or personal details" do
    record = inquiry!(guam)
    inquiry!(guam)
    path = "/api/v1/admin/inquiries"
    headers = staff_headers(guam_desk)
    expect { get "#{path}?q=Synthetic&kind=general", headers: headers }.to change(AuditLog, :count).by(1)
    expect(response).to have_http_status(:ok)
    entry = AuditLog.find_by!(request_id: request.request_id)
    expect(entry).to have_attributes(action: "inquiry.listed", actor_staff_user_id: guam_desk.id,
                                    target_type: "Inquiry", target_id: "list")
    expect(entry.metadata_json).to eq("count" => 2, "page" => 1, "searched" => true, "kind" => "general")

    expect { get "#{path}/#{record.id}", headers: headers }.to change(AuditLog, :count).by(1)
    expect(response).to have_http_status(:ok)
    expect(AuditLog.find_by!(request_id: request.request_id)).to have_attributes(
      action: "inquiry.viewed", actor_staff_user_id: guam_desk.id,
      target_type: "Inquiry", target_id: record.id.to_s, metadata_json: {}
    )

    expect { get "#{path}/#{record.id}", headers: staff_headers(saipan_manager) }.not_to change(AuditLog, :count)
    expect(response).to have_http_status(:forbidden)
  end

  describe "search" do
    let!(:old_one) do
      inquiry!(guam, name: "Zephyrine Quintanilla", email: "z.quint@example.test", phone: "+1 (671) 000-0457",
                     org: "Synthetic Reef Traders", at: 40.days.ago)
    end

    before { 30.times { |i| inquiry!(guam, at: (30 - i).hours.ago) } }

    it "finds an inquiry that isn't on page 1, by name, business, email, phone or reference" do
      page_one = list(owner)
      expect(page_one["meta"]["total_pages"]).to eq(2)
      expect(ids(page_one)).not_to include(old_one.id)

      [ "zephyrine", "QUINTANILLA zephyrine", "reef traders", "z.quint@", "671-000-0457", "0000457",
        old_one.public_reference.downcase ].each do |q|
        body = list(owner, "q=#{CGI.escape(q)}")
        expect(ids(body)).to eq([ old_one.id ]), "searching #{q.inspect}"
        expect(body["meta"]["search"]).to include("query" => q, "limited" => false)
      end

      expect(ids(list(owner, "q=nobody-by-this-name"))).to eq([])
    end

    it "only searches the islands the person looks after" do
      saipan_match = inquiry!(saipan, name: "Zephyrine Saipan Cousin")

      expect(ids(list(saipan_manager, "q=zephyrine"))).to eq([ saipan_match.id ])
      expect(ids(list(saipan_manager, "q=#{old_one.public_reference}"))).to eq([])
      expect(ids(list(guam_desk, "q=zephyrine"))).to eq([ old_one.id ])
      expect(ids(list(owner, "q=zephyrine"))).to contain_exactly(old_one.id, saipan_match.id)
    end

    it "decrypts only the newest inquiries (bounded), and says so, but still matches any reference" do
      stub_const("Api::V1::Admin::InquiriesController::SEARCH_SCAN_LIMIT", 10)

      body = list(owner, "q=zephyrine")
      expect(ids(body)).to eq([])
      expect(body["meta"]["search"]).to include("limited" => true, "scan_limit" => 10)

      expect(ids(list(owner, "q=#{old_one.public_reference}"))).to eq([ old_one.id ])
    end
  end

  describe "tabs, counts and order" do
    it "lists Mine, Unassigned and All with open counts, and puts open work oldest first" do
      mine_old = inquiry!(guam, at: 3.days.ago, status: "assigned", assigned_to_staff_user: guam_desk)
      mine_new = inquiry!(guam, at: 1.hour.ago, status: "assigned", assigned_to_staff_user: guam_desk)
      nobody = inquiry!(guam, at: 2.days.ago)
      owners = inquiry!(guam, at: 1.day.ago, status: "assigned", assigned_to_staff_user: owner)
      closed = inquiry!(guam, at: 5.days.ago, status: "closed", closing_outcome: "done", assigned_to_staff_user: guam_desk)
      spam = inquiry!(guam, at: 6.days.ago, status: "spam")
      inquiry!(saipan, at: 1.day.ago) # not the desk's island

      body = list(guam_desk, "status=open")
      expect(body["tab_counts"]).to eq("mine" => 2, "unassigned" => 1, "all" => 4)
      expect(body["meta"]["sort"]).to eq("oldest")
      expect(ids(body)).to eq([ mine_old.id, nobody.id, owners.id, mine_new.id ])

      expect(ids(list(guam_desk, "status=open&assigned_to=me"))).to eq([ mine_old.id, mine_new.id ])
      expect(ids(list(guam_desk, "status=open&assigned_to=none"))).to eq([ nobody.id ])
      expect(ids(list(guam_desk, "assigned_to=me"))).to eq([ mine_new.id, mine_old.id, closed.id ])

      everything = list(guam_desk)
      expect(everything["meta"]["sort"]).to eq("newest")
      expect(ids(everything)).not_to include(spam.id)
      expect(everything["counts"]).to include("new" => 1, "assigned" => 3, "closed" => 1, "spam" => 1, "open" => 4,
                                              "total" => 5)
      expect(ids(list(guam_desk, "status=spam"))).to eq([ spam.id ])
      expect(ids(list(guam_desk, "status=open&sort=newest")).first).to eq(mine_new.id)

      get "/api/v1/admin/inquiries?assigned_to=someone", headers: staff_headers(guam_desk)
      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "status and assignee" do
    let!(:inquiry) { inquiry!(guam) }

    it "moves New to Assigned when someone is given it, and back to New when they're taken off" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["inquiry"]).to include("status" => "assigned",
                                                         "assigned_to_staff_user_id" => guam_desk.id)

      # Saying "New" outright together with a person is refused, not quietly changed.
      other = inquiry!(guam)
      patch_inquiry(owner, other, { status: "new", assigned_to_staff_user_id: guam_desk.id })
      expect(response).to have_http_status(:unprocessable_content)
      expect(other.reload).to have_attributes(status: "new", assigned_to_staff_user_id: nil)

      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: nil })
      expect(response).to have_http_status(:ok)
      expect(inquiry.reload).to have_attributes(status: "new", assigned_to_staff_user_id: nil)
    end

    it "refuses Assigned with nobody, and New with someone, in plain words" do
      patch_inquiry(owner, inquiry, { status: "assigned" })
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Choose who has it before marking it Assigned.")
      expect(inquiry.reload.status).to eq("new")

      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      patch_inquiry(owner, inquiry, { status: "new" })
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("An inquiry someone has can't be New. Remove the person first.")

      expect { inquiry.reload.update!(status: "assigned", assigned_to_staff_user_id: nil) }
        .to raise_error(ActiveRecord::RecordInvalid)
    end

    it "closes with an outcome (Approved and Declined only for sponsorships) and marks spam out of the counts" do
      # The model needs an outcome to close...
      expect { inquiry.update!(status: "closed", closing_outcome: nil) }
        .to raise_error(ActiveRecord::RecordInvalid, /Choose how it ended before closing it/)
      # ...but for one release a screen loaded before the deploy (no outcome sent) closes as Done.
      stale = inquiry!(guam)
      patch_inquiry(owner, stale, { status: "closed" })
      expect(response).to have_http_status(:ok)
      expect(stale.reload).to have_attributes(status: "closed", closing_outcome: "done")
      patch_inquiry(owner, stale, { status: "closed", closing_outcome: "" })
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Choose how it ended before closing it.")

      patch_inquiry(owner, inquiry.reload, { status: "closed", closing_outcome: "approved" })
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("only for sponsorship requests")

      patch_inquiry(owner, inquiry, { status: "closed", closing_outcome: "referred" })
      expect(response).to have_http_status(:ok)
      expect(inquiry.reload).to have_attributes(status: "closed", closing_outcome: "referred")

      sponsorship = inquiry!(guam, kind: "sponsorship")
      patch_inquiry(owner, sponsorship, { status: "closed", closing_outcome: "declined" })
      expect(response).to have_http_status(:ok)

      # Reopening clears the outcome.
      patch_inquiry(owner, inquiry, { status: "new" })
      expect(inquiry.reload).to have_attributes(status: "new", closing_outcome: nil)

      patch_inquiry(owner, inquiry, { status: "spam" })
      expect(response).to have_http_status(:ok)
      get "/api/v1/admin/overview", headers: staff_headers(owner)
      expect(response.parsed_body.dig("counts", "new_inquiries")).to eq(0)

      # The database refuses an unknown outcome too.
      expect { Inquiry.transaction(requires_new: true) { inquiry.update_columns(closing_outcome: "won") } }
        .to raise_error(ActiveRecord::StatementInvalid)
    end
  end

  describe "notes timeline" do
    let!(:inquiry) { inquiry!(guam) }

    def add_note(user, body)
      post "/api/v1/admin/inquiries/#{inquiry.id}/notes", params: { note: { body: body } }, as: :json,
                                                          headers: staff_headers(user)
    end

    it "appends each note with its author and time, so two people never overwrite each other" do
      add_note(guam_desk, "Called back, left a voicemail.")
      expect(response).to have_http_status(:created)
      expect(response.parsed_body["note"]).to include("body" => "Called back, left a voicemail.",
                                                      "author_name" => guam_desk.full_name, "source" => "staff")

      # The second person's screen never saw the first note; adding theirs keeps both.
      add_note(owner, "Sent the price list.")
      expect(response).to have_http_status(:created)
      notes = response.parsed_body.dig("inquiry", "notes")
      expect(notes.map { |n| [ n["body"], n["author_staff_user_id"] ] }).to eq([
        [ "Called back, left a voicemail.", guam_desk.id ],
        [ "Sent the price list.", owner.id ]
      ])

      # Old screens that still send the single notes box can't replace the timeline: their text
      # is added after it (see the legacy-tab spec below).
      patch_inquiry(owner, inquiry, { internal_notes: "Overwrite everything" })
      expect(inquiry.reload.notes.map(&:body))
        .to eq([ "Called back, left a voicemail.", "Sent the price list.", "Overwrite everything" ])

      # One note can't be edited: the model and the database both refuse.
      note = inquiry.notes.first
      expect { note.update!(body: "Changed") }.to raise_error(ActiveRecord::ReadOnlyRecord)
      expect { InquiryNote.transaction(requires_new: true) { InquiryNote.where(id: note.id).update_all(body: "Changed") } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot be changed/)

      # Encrypted at rest, and the activity log says a note was added, never what it says.
      raw = ActiveRecord::Base.connection.select_values("SELECT body FROM inquiry_notes").join
      expect(raw).not_to include("voicemail")
      log = AuditLog.where(action: "inquiry.note_added").order(:id).last
      expect(log.metadata_json).to include("public_reference" => inquiry.public_reference)
      expect(log.metadata_json.to_json).not_to include("price list")
    end

    it "refuses an empty note, and a note from someone who can only look or is on another island" do
      add_note(guam_desk, "   ")
      expect(response).to have_http_status(:unprocessable_content)

      viewer = staff_with_roles!(custom_role!("I1 inquiry viewer", { "inquiries" => "view" }))
      add_note(viewer, "Hello")
      expect(response).to have_http_status(:forbidden)

      add_note(saipan_manager, "Hello")
      expect(response).to have_http_status(:forbidden)
      expect(inquiry.notes.count).to eq(0)
    end
  end

  describe "handoff summary" do
    let!(:inquiry) do
      inquiry!(guam, name: "Synthetic Handoff Contact", email: "handoff@example.test", phone: "+1 (671) 000-0199",
                     org: "Synthetic Handoff Mart")
    end

    it "returns the contact details and message, and records each print without the details" do
      viewer = staff_with_roles!(custom_role!("I1 handoff viewer", { "inquiries" => "view" }))
      post "/api/v1/admin/inquiries/#{inquiry.id}/handoff", headers: staff_headers(viewer)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["handoff"]).to include(
        "public_reference" => inquiry.public_reference, "contact_name" => "Synthetic Handoff Contact",
        "contact_email" => "handoff@example.test", "contact_phone" => "+1 (671) 000-0199",
        "message" => "Synthetic inquiry message.", "printed_by" => viewer.full_name
      )

      log = AuditLog.where(action: "inquiry.handoff_printed").order(:id).last
      expect(log).to have_attributes(actor_staff_user_id: viewer.id, target_id: inquiry.id.to_s)
      expect(log.metadata_json.to_json).not_to include("handoff@example.test", "Synthetic Handoff", "000-0199")

      post "/api/v1/admin/inquiries/#{inquiry.id}/handoff", headers: staff_headers(saipan_manager)
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "the email to the person given an inquiry" do
    let!(:inquiry) { inquiry!(guam, name: "Synthetic Private Name", email: "private@example.test") }

    it "is queued when someone else is assigned, not when people take it themselves" do
      expect { patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id }) }
        .to have_enqueued_job(StaffAlertJob).with(kind_of(Integer))
      delivery = NotificationDelivery.order(:id).last
      expect(delivery).to have_attributes(alert_kind: "inquiry_assigned", subject_type: "Inquiry",
                                          subject_id: inquiry.id, status: "queued")
      expect(response.parsed_body["assignee_alert_queued"]).to be(true)

      # Same person again: nothing new.
      expect { patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id }) }
        .not_to have_enqueued_job(StaffAlertJob)
      # Taking it yourself: no email to yourself.
      expect { patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: owner.id }) }
        .not_to have_enqueued_job(StaffAlertJob)
    end

    it "goes to the assignee with a link and no customer details, and to the test inbox on the test site" do
      sent = []
      StaffAlertEmail.custom_sender = ->(envelope) { sent << envelope; { status: "delivered", id: "re_i1" } }
      inquiry.update!(status: "assigned", assigned_to_staff_user: guam_desk)

      result = StaffAlertEmail.deliver("inquiry_assigned", inquiry, env: LIVE_ENV)
      expect(result).to be_delivered
      expect(sent.last[:to]).to eq([ guam_desk.email ])
      expect(sent.last[:subject]).to include("given to you", inquiry.public_reference)
      expect(sent.last[:text]).to include("https://admin.example.test/?section=inquiries&inquiry=#{inquiry.id}")
      expect(sent.last.values_at(:subject, :text).join).not_to include("Synthetic Private Name", "private@example.test",
                                                                       "Synthetic inquiry message")

      StaffAlertEmail.deliver("inquiry_assigned", inquiry, env: PREVIEW_ENV)
      expect(sent.last[:to]).to eq([ InquiryNotificationService.resolve_sandbox_email(env: PREVIEW_ENV) ])
      expect(sent.last[:subject]).to start_with(StaffAlertEmail::TEST_SITE_PREFIX)
    end

    it "fails plainly when nobody has it any more or the person's address is personal" do
      sent = []
      StaffAlertEmail.custom_sender = ->(envelope) { sent << envelope; { status: "delivered" } }

      expect(StaffAlertEmail.deliver("inquiry_assigned", inquiry, env: LIVE_ENV).error_code).to eq("assignee_gone")

      personal = staff_with_roles!("owner")
      personal.update_columns(email: "someone@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}")
      inquiry.update!(status: "assigned", assigned_to_staff_user: personal)
      expect(StaffAlertEmail.deliver("inquiry_assigned", inquiry.reload, env: LIVE_ENV).error_code)
        .to eq("assignee_personal_address")
      expect(sent).to be_empty

      personal.update_columns(email: "not-an-address")
      expect(StaffAlertEmail.deliver("inquiry_assigned", inquiry.reload, env: LIVE_ENV).error_code)
        .to eq("assignee_bad_address")
      expect(NotificationDelivery::PROBLEM_WORDS)
        .to include("assignee_gone", "assignee_personal_address", "assignee_bad_address")
    end
  end

  # Review fix: the email goes once, to the right person, and never warns the Owner about an
  # email that no longer needed to go.
  describe "the assignee email when the inquiry changes hands quickly" do
    let!(:inquiry) { inquiry!(guam) }
    let!(:other_desk) { staff_with_roles!([ "inquiries-desk", { branch: guam } ]) }
    let(:sent) { [] }

    before do
      StaffAlertEmail.custom_sender = ->(envelope) { sent << envelope[:to]; { status: "delivered", id: "re_i1" } }
      allow(InquiryNotificationService).to receive(:preview_sandbox_mode?).and_return(false)
    end

    def drain!
      5.times do
        break if enqueued_jobs.empty?

        perform_enqueued_jobs
      end
    end

    def deliveries = NotificationDelivery.where(alert_kind: "inquiry_assigned", subject_id: inquiry.id).order(:id)

    it "A then B before the job runs sends one email, to B" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: other_desk.id })
      drain!
      expect(sent).to eq([ [ other_desk.email ] ])
      expect(deliveries.pluck(:status, :error_code, :target_staff_user_id))
        .to eq([ [ "skipped", "superseded", guam_desk.id ], [ "delivered", nil, other_desk.id ] ])
    end

    it "A, B, then A again sends one email, to A" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: other_desk.id })
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      drain!
      expect(sent).to eq([ [ guam_desk.email ] ])
      expect(deliveries.pluck(:status)).to eq(%w[skipped skipped delivered])
    end

    it "A, then the Owner taking it themselves, sends nothing" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: owner.id })
      drain!
      expect(sent).to eq([])
      expect(deliveries.pluck(:status)).to eq(%w[skipped])
    end

    it "assigning someone while closing or marking spam sends nothing" do
      expect do
        patch_inquiry(owner, inquiry, { status: "closed", closing_outcome: "done", assigned_to_staff_user_id: guam_desk.id })
        expect(response).to have_http_status(:ok)
        spam = inquiry!(guam)
        patch_inquiry(owner, spam, { status: "spam", assigned_to_staff_user_id: guam_desk.id })
        expect(response).to have_http_status(:ok)
      end.not_to have_enqueued_job(StaffAlertJob)
    end

    it "a hand-back within a second raises no Owner warning" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: nil })
      drain!
      expect(sent).to eq([])
      expect(deliveries.pluck(:status, :error_code)).to eq([ [ "skipped", "superseded" ] ])
      expect(NotificationDelivery.needing_attention).to be_empty
      get "/api/v1/admin/overview", headers: staff_headers(owner)
      expect(response.parsed_body.dig("counts", "failed_alerts").to_i).to eq(0)
    end

    it "skips, without a warning, a person switched off before the email went out" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      guam_desk.update!(deactivated_at: Time.current)
      drain!
      expect(sent).to eq([])
      expect(deliveries.pluck(:status, :error_code)).to eq([ [ "skipped", "assignee_gone" ] ])
      expect(NotificationDelivery.needing_attention).to be_empty
    end
  end

  describe "an assignee who was switched off or moved" do
    it "doesn't block saving the status, and still refuses giving it to them anew" do
      inquiry = inquiry!(guam)
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      guam_desk.update!(deactivated_at: Time.current)

      patch_inquiry(owner, inquiry, { status: "closed", closing_outcome: "done", assigned_to_staff_user_id: guam_desk.id })
      expect(response).to have_http_status(:ok)
      expect(inquiry.reload).to have_attributes(status: "closed", assigned_to_staff_user_id: guam_desk.id)

      fresh = inquiry!(guam)
      patch_inquiry(owner, fresh, { assigned_to_staff_user_id: guam_desk.id })
      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "notes in the database" do
    let!(:inquiry) { inquiry!(guam) }

    def savepoint(&) = ActiveRecord::Base.transaction(requires_new: true, &)

    it "nulls the author when that staff member is deleted, and refuses any other change" do
      author = staff_with_roles!("owner")
      note = InquiryNote.create!(inquiry: inquiry, author_staff_user: author, body: "Synthetic note")
      author.staff_role_assignments.delete_all
      StaffUser.where(id: author.id).delete_all
      expect(note.reload).to have_attributes(author_staff_user_id: nil, body: "Synthetic note")

      other = InquiryNote.create!(inquiry: inquiry, author_staff_user: owner, body: "Kept")
      expect { savepoint { InquiryNote.where(id: other.id).update_all(author_staff_user_id: nil) } }
        .to raise_error(ActiveRecord::StatementInvalid, /cannot be changed/)
    end

    it "refuses deleting notes on their own, in the model and in SQL, but lets them go with their inquiry" do
      note = InquiryNote.create!(inquiry: inquiry, author_staff_user: owner, body: "Synthetic note")
      expect { note.destroy }.to raise_error(ActiveRecord::ReadOnlyRecord)
      expect { savepoint { InquiryNote.delete_all } }.to raise_error(ActiveRecord::StatementInvalid, /append-only/)
      expect { savepoint { ActiveRecord::Base.connection.execute("DELETE FROM inquiry_notes") } }
        .to raise_error(ActiveRecord::StatementInvalid, /append-only/)
      expect { savepoint { ActiveRecord::Base.connection.execute("TRUNCATE inquiry_notes") } }
        .to raise_error(ActiveRecord::StatementInvalid, /append-only; TRUNCATE/)
      expect(InquiryNote.count).to eq(1)

      Inquiry.where(id: inquiry.id).delete_all
      expect(InquiryNote.count).to eq(0)
    end

    it "lets the preview purge delete old inquiries and their notes" do
      PlatformRuntimeMarker.delete_all
      PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "preview")
      old = inquiry!(guam, at: 30.days.ago)
      InquiryNote.create!(inquiry: old, author_staff_user: owner, body: "Old note")
      InquiryNote.create!(inquiry: inquiry, author_staff_user: owner, body: "Recent note")

      result = PreviewPiiPurgeJob.perform_now(cutoff: 14.days.ago, env: { "PLATFORM_MODE" => "preview" })
      expect(result).to include(purged_inquiries_count: 1)
      expect(InquiryNote.pluck(:inquiry_id)).to eq([ inquiry.id ])
    end
  end

  describe "privacy and load" do
    it "keeps note text and search words out of the logs" do
      inquiry = inquiry!(guam)
      logged = []
      callback = ->(*, payload) { logged << payload[:params] << payload[:request]&.filtered_path }
      ActiveSupport::Notifications.subscribed(callback, "process_action.action_controller") do
        post "/api/v1/admin/inquiries/#{inquiry.id}/notes", params: { note: { body: "Synthetic secret note" } },
                                                            as: :json, headers: staff_headers(owner)
        get "/api/v1/admin/inquiries?q=zephyrine.private%40example.test", headers: staff_headers(owner)
      end
      text = logged.to_s
      expect(text).to include("[FILTERED]")
      expect(text).not_to include("Synthetic secret note", "zephyrine")
    end

    it "only reads note[body], never a bare body" do
      inquiry = inquiry!(guam)
      post "/api/v1/admin/inquiries/#{inquiry.id}/notes", params: { body: "Bare body" }, as: :json,
                                                          headers: staff_headers(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(InquiryNote.count).to eq(0)
    end

    it "never lets a browser keep an inquiry answer" do
      inquiry = inquiry!(guam)
      get "/api/v1/admin/inquiries", headers: staff_headers(owner)
      expect(response.headers["Cache-Control"]).to include("no-store")
      get "/api/v1/admin/inquiries/#{inquiry.id}", headers: staff_headers(owner)
      expect(response.headers["Cache-Control"]).to include("no-store")
      post "/api/v1/admin/inquiries/#{inquiry.id}/handoff", headers: staff_headers(owner)
      expect(response.headers["Cache-Control"]).to include("no-store")
    end

    it "matches phone digits only when the search looks like a phone number" do
      grill = inquiry!(guam, name: "Synthetic Buyer", org: "Synthetic 671 Grill", phone: "+1 (671) 000-0111")
      other = inquiry!(guam, name: "Synthetic Other", phone: "+1 (671) 000-0222")
      expect(ids(list(owner, "q=#{CGI.escape("671 Grill")}"))).to eq([ grill.id ])
      expect(ids(list(owner, "q=671"))).to contain_exactly(grill.id, other.id)
      expect(ids(list(owner, "q=#{CGI.escape("(671) 000-0222")}"))).to eq([ other.id ])
    end

    it "shows text saved to the old notes box during the deploy as a legacy note" do
      inquiry = inquiry!(guam)
      inquiry.update_columns(internal_notes: "Written by a screen loaded before the deploy")
      get "/api/v1/admin/inquiries/#{inquiry.id}", headers: staff_headers(owner)
      expect(response.parsed_body.dig("inquiry", "notes").last)
        .to include("body" => "Written by a screen loaded before the deploy", "source" => "imported")
    end

    it "throttles searches (30 a minute per connection) but not plain list loads" do
      original_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      stub_const("Rack::Attack::INQUIRY_SEARCH_THROTTLE_LIMIT", 2)
      headers = staff_headers(owner).merge("REMOTE_ADDR" => "203.0.113.91")

      2.times do
        get "/api/v1/admin/inquiries?q=synthetic", headers: headers
        expect(response).to have_http_status(:ok)
      end
      get "/api/v1/admin/inquiries?q=synthetic", headers: headers
      expect(response).to have_http_status(:too_many_requests)
      get "/api/v1/admin/inquiries", headers: headers
      expect(response).to have_http_status(:ok)
      # A format suffix or HEAD is the same search and counts against the same budget.
      get "/api/v1/admin/inquiries.xml?q=synthetic", headers: headers
      expect(response).to have_http_status(:too_many_requests)
      head "/api/v1/admin/inquiries?q=synthetic", headers: headers
      expect(response).to have_http_status(:too_many_requests)
    ensure
      Rack::Attack.cache.store = original_store
    end

    it "shows the last page when the page asked for has emptied" do
      3.times { inquiry!(guam) }
      body = list(owner, "per_page=2&page=5")
      expect(body["meta"]).to include("page" => 2, "total_pages" => 2)
      expect(body["inquiries"].size).to eq(1)
    end
  end

  # CodeRabbit on beab4b6: the deploy window and quick hand-overs.
  describe "a tab still on the old screen during the deploy" do
    let!(:inquiry) { inquiry!(guam) }

    it "adds the old notes box text as a note instead of dropping it, once" do
      InquiryNote.create!(inquiry: inquiry, body: "Imported by the migration", source: "imported")
      # The old screen sends its whole form on every save: status, person and the notes box.
      old_payload = { status: "assigned", assigned_to_staff_user_id: guam_desk.id,
                      internal_notes: "Imported by the migration\nCalled them back on Friday." }
      patch_inquiry(owner, inquiry, old_payload)
      expect(response).to have_http_status(:ok)
      notes = response.parsed_body.dig("inquiry", "notes")
      expect(notes.map { |n| [ n["body"], n["source"], n["author_staff_user_id"] ] }).to eq([
        [ "Imported by the migration", "imported", nil ],
        [ "Imported by the migration\nCalled them back on Friday.", "legacy_tab", owner.id ]
      ])
      expect(inquiry.reload.internal_notes).to be_nil

      # Saving again with the same box adds nothing; the unchanged imported text adds nothing.
      patch_inquiry(owner, inquiry, old_payload)
      patch_inquiry(owner, inquiry, old_payload.merge(internal_notes: "Imported by the migration"))
      expect(inquiry.notes.reload.count).to eq(2)
      expect(AuditLog.where(action: "inquiry.note_added", target_id: inquiry.id.to_s).count).to eq(1)
    end
  end

  describe "hand-overs that cross" do
    let!(:inquiry) { inquiry!(guam) }
    let!(:desk_c) { staff_with_roles!([ "inquiries-desk", { branch: guam } ]) }
    let(:sent) { [] }

    before do
      StaffAlertEmail.custom_sender = ->(envelope) { sent << envelope[:to]; { status: "delivered", id: "re_i1" } }
      allow(InquiryNotificationService).to receive(:preview_sandbox_mode?).and_return(false)
    end

    it "B then C: B's waiting email is skipped when C is queued, and only C is emailed" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      first = NotificationDelivery.where(alert_kind: "inquiry_assigned").order(:id).last
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: desk_c.id })
      expect(first.reload).to have_attributes(status: "skipped", error_code: "superseded")

      # The jobs run in either order: B's sees it's settled, C's sends to C.
      jobs = enqueued_jobs.dup
      clear_enqueued_jobs
      jobs.reverse_each { |job| StaffAlertJob.perform_now(*job["arguments"]) }
      expect(sent).to eq([ [ desk_c.email ] ])
    end

    it "a hand-back before the job runs sends nothing, and the email goes to whoever has it at send time" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      delivery = NotificationDelivery.where(alert_kind: "inquiry_assigned").order(:id).last
      Inquiry.where(id: inquiry.id).update_all(status: "new", assigned_to_staff_user_id: nil)
      StaffAlertJob.perform_now(delivery.id)
      expect(sent).to eq([])
      expect(delivery.reload).to have_attributes(status: "skipped", error_code: "superseded")
    end

    # A real PostgreSQL error (not a stubbed raise) aborts the statement's transaction; the
    # savepoints in queue_for! must keep the save around it alive.
    def fail_in_postgres
      ActiveRecord::Base.connection.execute("SELECT 1 / 0")
    end

    it "still saves the hand-over when recording the email hits a database error" do
      allow(NotificationDelivery).to receive(:create!).and_wrap_original do |original, *args, **kwargs|
        fail_in_postgres
        original.call(*args, **kwargs)
      end
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["assignee_alert_queued"]).to be(false)
      expect(inquiry.reload).to have_attributes(status: "assigned", assigned_to_staff_user_id: guam_desk.id)
      expect(NotificationDelivery.where(alert_kind: "inquiry_assigned", subject_id: inquiry.id)).to be_empty
      expect(AuditLog.where(action: "inquiry.updated", target_id: inquiry.id.to_s).count).to eq(1)
    end

    it "still saves the hand-over when queueing the job hits a database error, and marks the email failed" do
      allow(StaffAlertJob).to receive(:perform_later) { fail_in_postgres }
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["assignee_alert_queued"]).to be(false)
      expect(inquiry.reload).to have_attributes(status: "assigned", assigned_to_staff_user_id: guam_desk.id)
      expect(NotificationDelivery.where(alert_kind: "inquiry_assigned", subject_id: inquiry.id).pluck(:status, :error_code))
        .to eq([ [ "failed", "queue_failed" ] ])
    end

    it "never overwrites an older email a job has already delivered" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      first = NotificationDelivery.where(alert_kind: "inquiry_assigned").order(:id).last
      first.update_columns(status: "delivered", delivered_at: Time.current)
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: desk_c.id })
      expect(first.reload.status).to eq("delivered")

      skipped = NotificationDelivery.create!(alert_kind: "inquiry_assigned", subject_type: "Inquiry",
                                             subject_id: inquiry.id, status: "skipped", error_code: "superseded")
      skipped.mark_failed!("provider_rejected")
      skipped.note_retry!("provider_unavailable")
      expect(skipped.reload).to have_attributes(status: "skipped", error_code: "superseded")
    end

    it "says the email was queued only when it was" do
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: owner.id })
      expect(response.parsed_body["assignee_alert_queued"]).to be(false)
      patch_inquiry(owner, inquiry, { assigned_to_staff_user_id: guam_desk.id })
      expect(response.parsed_body["assignee_alert_queued"]).to be(true)
    end
  end
end
