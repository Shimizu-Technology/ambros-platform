require "rails_helper"

# LC-19: inquiries closed (or marked spam) over 24 months ago lose their personal details; the
# reference, kind, island, status and dates stay. Legal holds are skipped. Audited with counts only.
RSpec.describe InquiryRetentionJob, type: :request do
  let!(:guam) { Branch.create!(slug: "lc19-guam", name: "LC19 Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:owner) { staff_with_roles!("owner") }

  before do
    configure_test_clerk_jwks!
    InquiryNote.delete_all
    Inquiry.delete_all
  end

  def inquiry!(status: "new", closed_at: nil, kind: "general", **attrs)
    inquiry = Inquiry.create!(kind: kind, branch: guam, contact_name: "Synthetic Buyer", contact_email: "lc19-#{SecureRandom.hex(3)}@example.test",
                              contact_phone: "+1 (671) 000-0190", organization_name: "Synthetic Traders",
                              message: "Synthetic inquiry message.", submitted_ip_hash: "a" * 64,
                              details_json: kind == "sponsorship" ? { "sponsorship_scope" => "individual_team" } : {}, **attrs)
    if status != "new"
      inquiry.update!(status: status, closing_outcome: status == "closed" ? "done" : nil)
      inquiry.update_columns(closed_at: closed_at) if closed_at
    end
    InquiryNote.create!(inquiry: inquiry, body: "Synthetic note.", source: "staff")
    inquiry.reload
  end

  it "removes the details of inquiries closed or marked spam over 24 months ago, and keeps the record" do
    old_closed = inquiry!(status: "closed", closed_at: 25.months.ago, kind: "sponsorship")
    old_spam = inquiry!(status: "spam", closed_at: 30.months.ago)
    recent = inquiry!(status: "closed", closed_at: 23.months.ago)
    still_open = inquiry!(created_at: 4.years.ago)

    result = described_class.perform_now
    expect(result).to eq(anonymized_count: 2, removed_notes_count: 2, skipped_legal_hold_count: 0)

    [ old_closed, old_spam ].each do |inquiry|
      inquiry.reload
      expect(inquiry.anonymized_at).to be_present
      expect(inquiry.attributes.slice("contact_name", "contact_email", "contact_phone", "organization_name", "message",
                                      "details_json", "internal_notes", "submitted_ip_hash").values).to all(be_nil)
      expect(inquiry.notes).to be_empty
    end
    old_closed.reload
    expect(old_closed).to have_attributes(kind: "sponsorship", branch_id: guam.id, status: "closed", closing_outcome: "done")
    expect(old_closed.public_reference).to start_with("INQ-")

    [ recent, still_open ].each do |inquiry|
      expect(inquiry.reload.anonymized_at).to be_nil
      expect(inquiry.contact_name).to eq("Synthetic Buyer")
      expect(inquiry.notes.size).to eq(1)
    end
  end

  it "skips an inquiry on legal hold, and clears it once the hold is released" do
    held = inquiry!(status: "closed", closed_at: 3.years.ago)
    held.update!(legal_hold_at: Time.current, legal_hold_reason: "Synthetic lawyer's letter")

    expect(described_class.perform_now).to include(anonymized_count: 0, skipped_legal_hold_count: 1)
    expect(held.reload.contact_name).to eq("Synthetic Buyer")

    held.update!(legal_hold_at: nil, legal_hold_reason: nil)
    expect(described_class.perform_now).to include(anonymized_count: 1, skipped_legal_hold_count: 0)
    expect(held.reload.anonymized_at).to be_present
  end

  it "audits one batch entry with counts only" do
    inquiry!(status: "closed", closed_at: 25.months.ago)
    described_class.perform_now
    entry = AuditLog.where(action: "inquiry.retention_purge").last
    expect(entry).to have_attributes(actor_role: "system", target_type: "Inquiry", target_id: "batch")
    expect(entry.metadata_json.keys).to contain_exactly("anonymized_count", "removed_notes_count", "skipped_legal_hold_count",
                                                        "retention_months", "as_of")
    expect(entry.metadata_json.to_json).not_to include("INQ-", "Synthetic")
  end

  it "writes each batch's counts in that batch's transaction, and the legal-hold count once" do
    stub_const("InquiryRetentionJob::BATCH", 1)
    2.times { inquiry!(status: "closed", closed_at: 25.months.ago) }
    held = inquiry!(status: "closed", closed_at: 25.months.ago)
    held.update!(legal_hold_at: Time.current, legal_hold_reason: "Synthetic hold")

    expect(described_class.perform_now).to include(anonymized_count: 2, skipped_legal_hold_count: 1)
    entries = AuditLog.where(action: "inquiry.retention_purge").order(:id).map(&:metadata_json)
    expect(entries.map { |m| m["anonymized_count"] }).to eq([ 1, 1 ])
    expect(entries.map { |m| m["skipped_legal_hold_count"] }).to eq([ 1, 0 ])
  end

  it "keeps a batch's removals only together with its audit entry" do
    inquiry = inquiry!(status: "closed", closed_at: 25.months.ago)
    allow(AuditLog).to receive(:record!).and_raise(ActiveRecord::RecordInvalid)
    expect { described_class.perform_now }.to raise_error(ActiveRecord::RecordInvalid)
    expect(inquiry.reload.anonymized_at).to be_nil
    expect(inquiry.contact_name).to eq("Synthetic Buyer")
  end

  it "shows the removal date from the configured period" do
    stub_const("ENV", ENV.to_h.merge("INQUIRY_RETENTION_MONTHS" => "36"))
    inquiry = inquiry!(status: "closed")
    expect(inquiry.details_removed_after).to be_within(5.seconds).of(36.months.from_now)
    expect(Inquiry.retention_months).to eq(36)
  end

  it "can lengthen the period but never shorten it below 24 months" do
    expect(described_class.retention_period(env: { "INQUIRY_RETENTION_MONTHS" => "36" })).to eq(36.months)
    expect(described_class.retention_period(env: { "INQUIRY_RETENTION_MONTHS" => "6" })).to eq(24.months)
    expect(described_class.retention_period(env: { "INQUIRY_RETENTION_MONTHS" => "soon" })).to eq(24.months)
  end

  it "is scheduled daily in every mode" do
    schedule = YAML.safe_load(ERB.new(Rails.root.join("config/recurring.yml").read).result, aliases: true)
    expect(schedule.dig("production", "inquiry_retention")).to include("class" => "InquiryRetentionJob", "schedule" => "every day at 3:30am")
  end

  it "starts the clock when it's closed or marked spam, and stops it if it's reopened" do
    inquiry = inquiry!
    expect(inquiry.closed_at).to be_nil
    inquiry.update!(status: "spam")
    expect(inquiry.closed_at).to be_within(5.seconds).of(Time.current)
    expect(inquiry.details_removed_after).to be_within(5.seconds).of(24.months.from_now)
    inquiry.update!(status: "new")
    expect(inquiry.closed_at).to be_nil
  end

  it "still never lets a note be deleted or changed on its own" do
    inquiry = inquiry!(status: "closed", closed_at: 25.months.ago)
    note = inquiry.notes.first
    expect do
      Inquiry.transaction do
        Inquiry.connection.execute("SET LOCAL ambros.inquiry_retention = 'on'")
        InquiryNote.where(id: note.id).delete_all
      end
    end.to raise_error(ActiveRecord::StatementInvalid, /append-only/)
    expect { InquiryNote.where(id: note.id).delete_all }.to raise_error(ActiveRecord::StatementInvalid, /append-only/)
  end

  describe "admin" do
    def patch_inquiry(inquiry, params)
      patch "/api/v1/admin/inquiries/#{inquiry.id}", params: { inquiry: params }, as: :json, headers: staff_headers(owner)
    end

    it "puts an inquiry on legal hold with a reason, shows when its details go, and audits it" do
      inquiry = inquiry!(status: "closed")
      get "/api/v1/admin/inquiries/#{inquiry.id}", headers: staff_headers(owner)
      expect(Time.zone.parse(response.parsed_body.dig("inquiry", "details_removed_after"))).to be_within(5.seconds).of(24.months.from_now)

      patch_inquiry(inquiry, legal_hold: true, legal_hold_reason: "Synthetic records request")
      expect(response).to have_http_status(:ok)
      body = response.parsed_body["inquiry"]
      expect(body).to include("legal_hold" => true, "legal_hold_reason" => "Synthetic records request", "details_removed_after" => nil)
      entry = AuditLog.where(action: "inquiry.updated", target_id: inquiry.id.to_s).last
      expect(entry.metadata_json).to include("legal_hold" => true)
      expect(entry.metadata_json.to_json).not_to include("Synthetic records request")

      patch_inquiry(inquiry, legal_hold: false)
      expect(response.parsed_body["inquiry"]).to include("legal_hold" => false, "legal_hold_reason" => nil)
    end

    it "shows a cleared inquiry without details, and refuses notes, prints and edits other than a hold" do
      inquiry = inquiry!(status: "closed", closed_at: 25.months.ago)
      described_class.perform_now

      get "/api/v1/admin/inquiries/#{inquiry.id}", headers: staff_headers(owner)
      body = response.parsed_body["inquiry"]
      expect(body).to include("contact_name" => nil, "message" => nil, "notes" => [], "status" => "closed")
      expect(body["anonymized_at"]).to be_present

      post "/api/v1/admin/inquiries/#{inquiry.id}/notes", params: { note: { body: "More" } }, as: :json, headers: staff_headers(owner)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("inquiry_details_removed")

      post "/api/v1/admin/inquiries/#{inquiry.id}/handoff", headers: staff_headers(owner)
      expect(response.parsed_body["code"]).to eq("inquiry_details_removed")

      patch_inquiry(inquiry, status: "new")
      expect(response).to have_http_status(:unprocessable_content)
      expect(inquiry.reload.status).to eq("closed")

      patch_inquiry(inquiry, legal_hold: true, legal_hold_reason: "Synthetic charge")
      expect(response).to have_http_status(:ok)
    end

    it "refuses a note that would land on an inquiry cleared while the request waited for its lock" do
      inquiry = inquiry!(status: "closed", closed_at: 25.months.ago)
      allow_any_instance_of(Inquiry).to receive(:lock!).and_wrap_original do |original, *args|
        # The retention job commits first: the row is cleared by the time the lock is granted.
        Inquiry.where(id: inquiry.id).update_all(anonymized_at: Time.current, contact_name: nil, contact_email: nil, message: nil)
        original.call(*args)
      end
      expect do
        post "/api/v1/admin/inquiries/#{inquiry.id}/notes", params: { note: { body: "Late note" } }, as: :json,
                                                            headers: staff_headers(owner)
      end.not_to change(InquiryNote, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("inquiry_details_removed")
    end

    it "lists cleared inquiries and still finds them by reference" do
      inquiry = inquiry!(status: "closed", closed_at: 25.months.ago)
      described_class.perform_now
      get "/api/v1/admin/inquiries?q=#{inquiry.public_reference}&status=all", headers: staff_headers(owner)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["inquiries"].map { |i| i["id"] }).to include(inquiry.id)
    end
  end
end
