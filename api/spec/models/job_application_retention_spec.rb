require "rails_helper"

# LC-16: an application is kept 12 months after the later of the day it came in and the hiring
# decision (29 CFR 1602.14, 1627.3(b)(1)). A job closing, or a hire for it, is a decision about
# every applicant to it. Keep-until dates only ever move later.
RSpec.describe "Job application retention from the hiring decision (LC-16)", type: :request do
  let!(:branch) { Branch.create!(slug: "lc16-guam", name: "LC16 Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:posting) do
    JobPosting.create!(branch: branch, title: "Synthetic LC16 Role", employment_type: "full_time",
                       summary: "Synthetic summary.", status: "open")
  end
  let!(:hr) { staff_with_roles!("owner") }

  before { configure_test_clerk_jwks! }

  def application!(job: posting, at: Time.current, name: "Synthetic Applicant")
    travel_to(at) do
      JobApplication.create!(job_posting: job, branch: job.branch, applicant_full_name: name,
                             applicant_email: "lc16-#{SecureRandom.hex(4)}@example.test", applicant_phone: "+1 (671) 000-0160",
                             answers_json: [], consent_attested: true, privacy_notice_version: "2026-12-v1")
    end
  end

  def purge(at)
    CareersRetentionPurgeJob.perform_now(as_of: at, attachment_cleaner: nil)
  end

  it "keeps an application with no decision 12 months from submission, as before" do
    submitted = Time.zone.parse("2027-01-10 09:00")
    application = application!(at: submitted)
    expect(application.retain_until).to be_within(1.second).of(submitted + 12.months)
    expect(application.decided_at).to be_nil
  end

  it "doesn't purge an application decided 11 months after submission until 12 months after the decision" do
    submitted = Time.zone.parse("2027-01-10 09:00")
    application = application!(at: submitted)
    decided = submitted + 11.months
    travel_to(decided) { application.update!(status: "closed", closed_reason: "not_selected") }

    application.reload
    expect(application.decided_at).to be_within(1.second).of(decided)
    expect(application.retain_until).to be_within(1.second).of(decided + 12.months)

    expect(purge(submitted + 12.months + 1.day)[:purged_count]).to eq(0)
    expect(JobApplication.exists?(application.id)).to be(true)
    expect(purge(decided + 12.months + 1.day)[:purged_count]).to eq(1)
    expect(JobApplication.exists?(application.id)).to be(false)
  end

  it "never purges a held application, whatever its dates" do
    application = application!(at: 3.years.ago)
    application.update!(legal_hold_at: Time.current, legal_hold_reason: "Synthetic EEOC inquiry")
    application.update_columns(retain_until: 2.years.ago)
    expect(purge(Time.current)[:purged_count]).to eq(0)
    expect(JobApplication.exists?(application.id)).to be(true)
  end

  it "never shortens a keep-until date that is already later" do
    application = application!
    far = 5.years.from_now
    application.update_columns(retain_until: far)
    application.update!(status: "closed", closed_reason: "withdrew")
    expect(application.reload.retain_until).to be_within(1.second).of(far)
  end

  it "never loses a later date another save wrote while this one was open" do
    application = application!
    stale = JobApplication.find(application.id)
    later = 4.years.from_now
    JobApplication.where(id: application.id).update_all(retain_until: later)

    stale.update!(status: "closed", closed_reason: "not_selected")
    expect(stale.retain_until).to be_within(1.second).of(later)
    expect(application.reload.retain_until).to be_within(1.second).of(later)
  end

  it "treats a hire as a decision about every applicant to the job" do
    submitted = Time.zone.parse("2027-02-01 09:00")
    chosen = application!(at: submitted, name: "Synthetic Chosen")
    other = application!(at: submitted, name: "Synthetic Other")
    other_job = JobPosting.create!(branch: branch, title: "Synthetic Unrelated", employment_type: "full_time",
                                   summary: "S.", status: "open")
    unrelated = application!(job: other_job, at: submitted)

    hired_at = submitted + 10.months
    travel_to(hired_at) { chosen.update!(status: "closed", closed_reason: "hired") }

    expect(other.reload.retain_until).to be_within(1.second).of(hired_at + 12.months)
    expect(other.decided_at).to be_nil
    expect(unrelated.reload.retain_until).to be_within(1.second).of(submitted + 12.months)
  end

  it "treats closing the job as a decision about every applicant to it, and dates the close" do
    submitted = Time.zone.parse("2027-03-01 09:00")
    first = application!(at: submitted)
    second = application!(at: submitted + 1.month)
    closed_at = submitted + 9.months
    travel_to(closed_at) { posting.update!(status: "closed") }

    expect(posting.reload.closed_at).to be_within(1.second).of(closed_at)
    [ first, second ].each { |a| expect(a.reload.retain_until).to be_within(1.second).of(closed_at + 12.months) }

    # Reopening clears the close date and keeps every keep-until date.
    travel_to(closed_at + 1.day) { posting.update!(status: "open") }
    expect(posting.reload.closed_at).to be_nil
    expect(first.reload.retain_until).to be_within(1.second).of(closed_at + 12.months)
  end

  it "dates a new decision when an application is closed again after reopening" do
    application = application!(at: Time.zone.parse("2027-01-01"))
    travel_to(Time.zone.parse("2027-03-01")) { application.update!(status: "closed", closed_reason: "not_selected") }
    travel_to(Time.zone.parse("2027-04-01")) { application.update!(status: "reviewing") }
    expect(application.reload.closed_reason).to be_nil
    expect(application.retain_until).to be_within(1.second).of(Time.zone.parse("2028-03-01"))

    travel_to(Time.zone.parse("2027-06-01")) { application.update!(status: "closed", closed_reason: "hired") }
    expect(application.reload.decided_at).to be_within(1.second).of(Time.zone.parse("2027-06-01"))
    expect(application.retain_until).to be_within(1.second).of(Time.zone.parse("2028-06-01"))
  end

  it "refuses a decision we don't know, in the database too" do
    application = application!
    expect { application.update!(status: "closed", closed_reason: "fired") }.to raise_error(ActiveRecord::RecordInvalid)
    expect do
      application.update_columns(closed_reason: "fired")
    end.to raise_error(ActiveRecord::StatementInvalid, /job_applications_valid_closed_reason/)
  end

  describe "PATCH /api/v1/admin/job_applications/:id" do
    it "records how it ended, dates the decision, moves the keep-until date and audits it" do
      application = application!(at: 6.months.ago)
      patch "/api/v1/admin/job_applications/#{application.id}", as: :json, headers: staff_headers(hr),
            params: { job_application: { status: "closed", closed_reason: "hired" } }
      expect(response).to have_http_status(:ok)
      body = response.parsed_body["job_application"]
      expect(body).to include("status" => "closed", "closed_reason" => "hired")
      expect(Time.zone.parse(body["decided_at"])).to be_within(5.seconds).of(Time.current)
      expect(Time.zone.parse(body["retain_until"])).to be_within(5.seconds).of(12.months.from_now)

      entry = AuditLog.where(action: "careers.application.updated", target_id: application.id.to_s).last
      expect(entry.metadata_json).to include("closed_reason" => "hired", "retain_until" => body["retain_until"])
      expect(entry.metadata_json["updated_fields"]).to include("closed_reason", "status")
    end

    it "refuses an unknown decision in plain words and changes nothing" do
      application = application!
      patch "/api/v1/admin/job_applications/#{application.id}", as: :json, headers: staff_headers(hr),
            params: { job_application: { status: "closed", closed_reason: "fired" } }
      expect(response).to have_http_status(:unprocessable_content)
      expect(application.reload.status).to eq("new")
    end
  end
end
