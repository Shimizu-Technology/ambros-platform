require "rails_helper"

# Slice C1-HR (Careers, Applications and Form Templates rebuilt): the job editor's duties,
# requirements, pay and closing date; applicant counts per job; "Make a copy"; close, not delete,
# for a job people applied to; applicant name search scoped to what the person can see (and
# throttled); the job filter; and form templates that say how many jobs use them, refuse a delete
# while in use, and make their own web address and question keys.
RSpec.describe "Admin careers rebuilt (slice C1-HR)", type: :request do
  let!(:guam) { Branch.create!(slug: "c1hr-guam", name: "C1HR Guam", territory_code: "GU", timezone: "Pacific/Guam") }
  let!(:saipan) { Branch.create!(slug: "c1hr-saipan", name: "C1HR Saipan", territory_code: "MP", timezone: "Pacific/Guam") }
  let!(:owner) { staff_with_roles!("owner") }
  let!(:guam_hr) { staff_with_roles!([ "hr", { branch: guam } ]) }
  let!(:saipan_hr) { staff_with_roles!([ "hr", { branch: saipan } ]) }

  before { configure_test_clerk_jwks! }

  def job!(branch, title: "Synthetic Warehouse Associate", status: "open", **attrs)
    JobPosting.create!(branch: branch, title: title, employment_type: "full_time",
                       summary: "Synthetic summary.", status: status, **attrs)
  end

  def application!(job, name: "Synthetic Applicant", status: "new", at: Time.current)
    application = JobApplication.create!(
      job_posting: job, branch: job.branch, applicant_full_name: name,
      applicant_email: "applicant-#{SecureRandom.hex(4)}@example.test", applicant_phone: "+1 (671) 000-0101",
      answers_json: [], consent_attested: true, consent_attested_at: Time.current,
      privacy_notice_version: "2026-12-v1", retain_until: 12.months.from_now, status: status
    )
    application.update_columns(created_at: at)
    application
  end

  def get_json(user, path)
    get path, headers: staff_headers(user)
    expect(response).to have_http_status(:ok)
    response.parsed_body
  end

  def posting_json(user, job)
    get_json(user, "/api/v1/admin/job_postings")["job_postings"].find { |p| p["id"] == job.id }
  end

  it "audits each authorized list and detail read once without storing search text or personal details" do
    record = application!(job!(guam))
    application!(job!(guam))
    path = "/api/v1/admin/job_applications"
    headers = staff_headers(guam_hr)
    expect { get "#{path}?q=Synthetic&status=new&source=private", headers: headers }.to change(AuditLog, :count).by(1)
    expect(response).to have_http_status(:ok)
    entry = AuditLog.find_by!(request_id: request.request_id)
    expect(entry).to have_attributes(action: "careers.applications_listed", actor_staff_user_id: guam_hr.id,
                                    target_type: "JobApplication", target_id: "list")
    expect(entry.metadata_json).to eq("count" => 2, "page" => 1, "searched" => true, "status" => "new", "reference_filtered" => false)

    expect { get "#{path}/#{record.id}", headers: headers }.to change(AuditLog, :count).by(1)
    expect(response).to have_http_status(:ok)
    expect(AuditLog.find_by!(request_id: request.request_id)).to have_attributes(
      action: "careers.application_viewed", actor_staff_user_id: guam_hr.id,
      target_type: "JobApplication", target_id: record.id.to_s, metadata_json: {}
    )

    expect { get "#{path}/#{record.id}", headers: staff_headers(saipan_hr) }.not_to change(AuditLog, :count)
    expect(response).to have_http_status(:forbidden)
  end

  describe "the job editor's new fields" do
    it "saves duties, requirements, pay and closing date, and the public job page shows them" do
      job = job!(guam, status: "open")
      closes_at = "2027-01-31T13:59:59Z" # 11:59:59 pm on January 31 in Guam
      patch "/api/v1/admin/job_postings/#{job.id}", as: :json, headers: staff_headers(guam_hr), params: {
        job_posting: {
          responsibilities: "Load trucks.\nCount stock.",
          qualifications: "Can lift 50 lb.",
          compensation_note: "$15 to $18 an hour",
          closes_at: closes_at
        }
      }
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["job_posting"]).to include(
        "responsibilities" => "Load trucks.\nCount stock.", "qualifications" => "Can lift 50 lb.",
        "compensation_note" => "$15 to $18 an hour", "closes_at" => "2027-01-31T13:59:59Z"
      )
      expect(posting_json(owner, job)).to include("compensation_note" => "$15 to $18 an hour",
                                                   "closes_at" => "2027-01-31T13:59:59Z")

      travel_to(Time.zone.parse("2027-01-20T00:00:00Z")) do
        get "/api/v1/public/jobs/#{job.slug}"
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["job"]).to include(
          "responsibilities" => "Load trucks.\nCount stock.", "qualifications" => "Can lift 50 lb.",
          "compensation_note" => "$15 to $18 an hour", "closes_at" => "2027-01-31T13:59:59Z"
        )
      end

      # Clearing them takes them off.
      patch "/api/v1/admin/job_postings/#{job.id}", as: :json, headers: staff_headers(guam_hr),
            params: { job_posting: { compensation_note: "", closes_at: nil } }
      expect(response.parsed_body["job_posting"]).to include("compensation_note" => nil, "closes_at" => nil)
    end

    it "makes the web address from the title when none is sent, never reusing one" do
      2.times do
        post "/api/v1/admin/job_postings", as: :json, headers: staff_headers(guam_hr), params: {
          job_posting: { branch_id: guam.id, title: "Night Shift Forklift Operator!", employment_type: "full_time",
                         summary: "Synthetic summary.", status: "draft" }
        }
        expect(response).to have_http_status(:created)
      end
      slugs = JobPosting.where(title: "Night Shift Forklift Operator!").order(:id).pluck(:slug)
      expect(slugs).to eq(%w[night-shift-forklift-operator night-shift-forklift-operator-2])
    end
  end

  describe "applicant counts per job" do
    it "counts all and new applications per job, in a fixed number of queries" do
      busy = job!(guam, title: "Synthetic Busy Job")
      quiet = job!(guam, title: "Synthetic Quiet Job")
      application!(busy, status: "new")
      application!(busy, status: "new")
      application!(busy, status: "closed")

      expect(posting_json(owner, busy)).to include("applications_count" => 3, "new_applications_count" => 2)
      expect(posting_json(owner, quiet)).to include("applications_count" => 0, "new_applications_count" => 0)

      get "/api/v1/admin/job_postings", headers: staff_headers(owner) # warm up
      few = count_queries { get "/api/v1/admin/job_postings", headers: staff_headers(owner) }
      3.times { |i| application!(job!(saipan, title: "Synthetic Extra #{i}")) }
      many = count_queries { get "/api/v1/admin/job_postings", headers: staff_headers(owner) }
      expect(many).to eq(few)
    end
  end

  describe "Make a copy" do
    it "copies the job as a draft with a new web address and no closing date, and logs it" do
      template = ApplicationFormTemplate.create!(name: "Synthetic C1HR Form", branch: guam, fields_json: [])
      source = job!(guam, title: "Synthetic Driver", responsibilities: "Drive.", qualifications: "License.",
                          compensation_note: "$20 an hour", closes_at: 1.month.from_now,
                          application_form_template: template,
                          custom_fields_json: [ { "label" => "Can you work weekends?", "field_type" => "yes_no" } ])
      application!(source)

      post "/api/v1/admin/job_postings/#{source.id}/duplicate", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:created)
      copy = response.parsed_body["job_posting"]
      expect(copy).to include(
        "title" => "Synthetic Driver (copy)", "status" => "draft", "closes_at" => nil, "published_at" => nil,
        "responsibilities" => "Drive.", "qualifications" => "License.", "compensation_note" => "$20 an hour",
        "application_form_template_id" => template.id, "branch_id" => guam.id, "applications_count" => 0
      )
      expect(copy["slug"]).to eq("synthetic-driver-copy")
      expect(copy["custom_fields_json"]).to eq(source.custom_fields_json)
      log = AuditLog.where(action: "careers.job_posting.created", target_id: copy["id"]).sole
      expect(log.metadata_json).to include("duplicated_from_id" => source.id)
    end

    it "is refused for a job on an island the person doesn't look after" do
      source = job!(saipan)
      expect do
        post "/api/v1/admin/job_postings/#{source.id}/duplicate", headers: staff_headers(guam_hr)
      end.not_to change(JobPosting, :count)
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "close, not delete" do
    it "refuses to delete a job people applied to, in plain words, and deletes one nobody applied to" do
      applied = job!(guam)
      application!(applied)
      delete "/api/v1/admin/job_postings/#{applied.id}", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "job_has_applications")
      expect(response.parsed_body["message"]).to start_with("People have applied to this job, so it can't be deleted.")
      expect(JobPosting.exists?(applied.id)).to be(true)

      patch "/api/v1/admin/job_postings/#{applied.id}", as: :json, headers: staff_headers(guam_hr),
            params: { job_posting: { status: "closed" } }
      expect(response.parsed_body["job_posting"]).to include("status" => "closed", "applications_count" => 1)

      empty = job!(guam, status: "draft")
      delete "/api/v1/admin/job_postings/#{empty.id}", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:ok)
      expect(JobPosting.exists?(empty.id)).to be(false)
    end

    # LC-16: a job that was on the website is a job advertisement, kept 12 months after it closes.
    it "keeps a job that was posted publicly until 12 months after it closes, even with no applications" do
      posted = job!(guam)
      delete "/api/v1/admin/job_postings/#{posted.id}", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "job_recently_public")
      expect(response.parsed_body["message"]).to include("12 months after it closes")

      posted.update!(status: "closed")
      expect(posted.reload.closed_at).to be_within(5.seconds).of(Time.current)
      delete "/api/v1/admin/job_postings/#{posted.id}", headers: staff_headers(guam_hr)
      expect(response.parsed_body).to include("code" => "job_recently_public")

      # Moving it back to draft and clearing its publish date doesn't make it deletable.
      patch "/api/v1/admin/job_postings/#{posted.id}", as: :json, headers: staff_headers(guam_hr),
            params: { job_posting: { status: "draft", published_at: nil } }
      expect(response).to have_http_status(:ok)
      expect(posted.reload.published_at).to be_present
      delete "/api/v1/admin/job_postings/#{posted.id}", headers: staff_headers(guam_hr)
      expect(response.parsed_body).to include("code" => "job_recently_public")

      posted.update!(status: "closed")
      posted.update_columns(closed_at: 13.months.ago)
      delete "/api/v1/admin/job_postings/#{posted.id}", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:ok)
      expect(JobPosting.exists?(posted.id)).to be(false)
    end
  end

  describe "applications" do
    let!(:guam_job) { job!(guam, title: "Synthetic Guam Job") }
    let!(:other_guam_job) { job!(guam, title: "Synthetic Other Guam Job") }
    let!(:saipan_job) { job!(saipan, title: "Synthetic Saipan Job") }
    let!(:target) { application!(guam_job, name: "Zephyrine Quintanilla", at: 40.days.ago) }

    def ids(body) = body["job_applications"].map { |a| a["id"] }

    def list(user, query = "")
      get_json(user, "/api/v1/admin/job_applications#{query.empty? ? "" : "?#{query}"}")
    end

    it "finds an applicant by name across every page, or by reference" do
      30.times { |i| application!(guam_job, at: (30 - i).hours.ago) }
      page_one = list(guam_hr, "per_page=25")
      expect(page_one["meta"]["total_pages"]).to be >= 2
      expect(ids(page_one)).not_to include(target.id)

      [ "zephyrine", "QUINTANILLA zephyrine", "quint", target.public_reference.downcase ].each do |q|
        body = list(guam_hr, "q=#{CGI.escape(q)}")
        expect(ids(body)).to eq([ target.id ]), "searching #{q.inspect}"
        expect(body["meta"]["search"]).to include("query" => q, "limited" => false)
      end
      expect(ids(list(guam_hr, "q=nobody-by-this-name"))).to eq([])
    end

    it "only searches the islands the person reviews" do
      saipan_match = application!(saipan_job, name: "Zephyrine Saipan Cousin")

      expect(ids(list(saipan_hr, "q=zephyrine"))).to eq([ saipan_match.id ])
      expect(ids(list(saipan_hr, "q=#{target.public_reference}"))).to eq([])
      expect(ids(list(guam_hr, "q=zephyrine"))).to eq([ target.id ])
      expect(ids(list(owner, "q=zephyrine"))).to include(target.id, saipan_match.id)
    end

    it "searches within the status and job filters, and says when only the newest were searched" do
      application!(other_guam_job, name: "Zephyrine Other Job", status: "closed")
      expect(ids(list(guam_hr, "q=zephyrine&job_posting_id=#{other_guam_job.id}")).size).to eq(1)
      expect(ids(list(guam_hr, "q=zephyrine&status=new"))).to eq([ target.id ])

      stub_const("Api::V1::Admin::JobApplicationsController::SEARCH_SCAN_LIMIT", 1)
      application!(guam_job, name: "Newest Synthetic")
      body = list(guam_hr, "q=zephyrine&job_posting_id=#{guam_job.id}")
      expect(ids(body)).to eq([])
      expect(body["meta"]["search"]).to include("limited" => true, "scan_limit" => 1)
      # The reference is still found among all of them.
      expect(ids(list(guam_hr, "q=#{target.public_reference}"))).to eq([ target.id ])
    end

    it "filters by job and lists only the jobs on the person's islands to filter by" do
      other = application!(other_guam_job)
      body = list(guam_hr, "job_posting_id=#{other_guam_job.id}")
      expect(ids(body)).to eq([ other.id ])

      job_ids = body["jobs"].map { |j| j["id"] }
      expect(job_ids).to include(guam_job.id, other_guam_job.id)
      expect(job_ids).not_to include(saipan_job.id)
      expect(body["jobs"].first.keys).to contain_exactly("id", "title", "status", "branch_id", "branch_name")
      # A job on another island filters to nothing rather than leaking its applicants.
      expect(ids(list(guam_hr, "job_posting_id=#{saipan_job.id}"))).to eq([])
    end

    it "is never kept by a browser or proxy" do
      list(guam_hr)
      expect(response.headers["Cache-Control"]).to eq("no-store")
    end

    it "throttles searches (30 a minute per connection) but not plain list loads" do
      original_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      stub_const("Rack::Attack::APPLICATION_SEARCH_THROTTLE_LIMIT", 2)
      headers = staff_headers(guam_hr).merge("REMOTE_ADDR" => "203.0.113.92")

      2.times do
        get "/api/v1/admin/job_applications?q=synthetic", headers: headers
        expect(response).to have_http_status(:ok)
      end
      get "/api/v1/admin/job_applications?q=synthetic", headers: headers
      expect(response).to have_http_status(:too_many_requests)
      get "/api/v1/admin/job_applications", headers: headers
      expect(response).to have_http_status(:ok)
      get "/api/v1/admin/job_applications.json?q=synthetic", headers: headers
      expect(response).to have_http_status(:too_many_requests)
    ensure
      Rack::Attack.cache.store = original_store
    end

    it "keeps the search words out of the logs" do
      filter = ActiveSupport::ParameterFilter.new(Rails.application.config.filter_parameters)
      expect(filter.filter("q" => "Zephyrine", "job_posting_id" => "4")).to eq("q" => "[FILTERED]", "job_posting_id" => "4")
    end
  end

  describe "form templates" do
    def template!(name, branch: guam, fields: [])
      ApplicationFormTemplate.create!(name: name, branch: branch, fields_json: fields)
    end

    it "makes the web address and question keys, keeping keys the form already has" do
      post "/api/v1/admin/application_form_templates", as: :json, headers: staff_headers(guam_hr), params: {
        application_form_template: {
          branch_id: guam.id, name: "Warehouse Questions", active: true,
          fields_json: [
            { label: "Do you have a valid driver's license?", field_type: "yes_no", required: true },
            { label: "Do you have a valid driver's license?", field_type: "yes_no", required: false },
            { label: "123 Shift?", field_type: "select", options: [ "Day", "Night" ] }
          ]
        }
      }
      expect(response).to have_http_status(:created)
      created = response.parsed_body["application_form_template"]
      expect(created["slug"]).to eq("warehouse-questions")
      expect(created["fields_json"].map { |f| f["key"] }).to eq(
        %w[do_you_have_a_valid_driver_s_license do_you_have_a_valid_driver_s_license_2 question_123_shift]
      )

      # A second form with the same name gets its own address; an edit keeps the existing keys.
      expect(template!("Warehouse Questions").slug).to eq("warehouse-questions-2")
      patch "/api/v1/admin/application_form_templates/#{created['id']}", as: :json, headers: staff_headers(guam_hr),
            params: { application_form_template: { fields_json: created["fields_json"] + [ { label: "Shift?", field_type: "text" } ] } }
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["application_form_template"]["slug"]).to eq("warehouse-questions")
      expect(response.parsed_body["application_form_template"]["fields_json"].map { |f| f["key"] }).to eq(
        %w[do_you_have_a_valid_driver_s_license do_you_have_a_valid_driver_s_license_2 question_123_shift shift]
      )
    end

    it "gives a job's own questions keys that don't clash with its form's" do
      template = template!("Synthetic Keyed Form", fields: [ { "key" => "shift", "label" => "Shift", "field_type" => "text" } ])
      job = job!(guam, application_form_template: template, custom_fields_json: [ { "label" => "Shift", "field_type" => "text" } ])
      expect(job.custom_fields_json.map { |f| f["key"] }).to eq([ "job_shift" ])
    end

    it "says how many jobs use each form, in a fixed number of queries" do
      busy = template!("Synthetic Busy Form")
      idle = template!("Synthetic Idle Form")
      job!(guam, application_form_template: busy, status: "open")
      job!(guam, application_form_template: busy, status: "closed")

      list = get_json(guam_hr, "/api/v1/admin/application_form_templates")["application_form_templates"]
      expect(list.find { |t| t["id"] == busy.id }).to include("jobs_count" => 2, "active_jobs_count" => 1)
      expect(list.find { |t| t["id"] == idle.id }).to include("jobs_count" => 0, "active_jobs_count" => 0)

      get "/api/v1/admin/application_form_templates", headers: staff_headers(owner) # warm up
      few = count_queries { get "/api/v1/admin/application_form_templates", headers: staff_headers(owner) }
      3.times { |i| job!(guam, application_form_template: template!("Synthetic More #{i}")) }
      many = count_queries { get "/api/v1/admin/application_form_templates", headers: staff_headers(owner) }
      expect(many).to eq(few)
    end

    it "refuses to delete a form an open or draft job uses, and says how many" do
      used = template!("Synthetic Used Form")
      job!(guam, application_form_template: used, status: "open")
      job!(guam, application_form_template: used, status: "draft")
      closed_only = template!("Synthetic Closed Only Form")
      closed_job = job!(guam, application_form_template: closed_only, status: "closed")

      delete "/api/v1/admin/application_form_templates/#{used.id}", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "template_in_use")
      expect(response.parsed_body["message"]).to start_with("2 open or draft jobs use this form, so it can't be deleted.")
      expect(ApplicationFormTemplate.exists?(used.id)).to be(true)

      delete "/api/v1/admin/application_form_templates/#{closed_only.id}", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:ok)
      expect(closed_job.reload.application_form_template_id).to be_nil
    end
  end

  # Neon's review of 787b788.
  describe "question keys never clash between a job and its form" do
    def form!(name, fields: [])
      ApplicationFormTemplate.create!(name: name, branch: guam, fields_json: fields)
    end

    def patch_form(form, fields)
      patch "/api/v1/admin/application_form_templates/#{form.id}", as: :json, headers: staff_headers(guam_hr),
            params: { application_form_template: { fields_json: fields } }
    end

    it "gives a new form question a key no job using the form already has, and the job still saves" do
      form = form!("Synthetic Clash Form")
      # A job saved before "job_" keys, with a question keyed "shift".
      job = job!(guam, application_form_template: form,
                       custom_fields_json: [ { "key" => "shift", "label" => "Shift", "field_type" => "text" } ])

      patch_form(form, [ { label: "Shift", field_type: "text", required: true } ])
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["application_form_template"]["fields_json"].map { |f| f["key"] }).to eq([ "shift_2" ])

      patch "/api/v1/admin/job_postings/#{job.id}", as: :json, headers: staff_headers(guam_hr),
            params: { job_posting: { title: "Synthetic Still Saves" } }
      expect(response).to have_http_status(:ok)
      expect(job.reload.custom_fields_json.map { |f| f["key"] }).to eq([ "shift" ])
    end

    it "refuses a form question sent with a key a job using the form asks under, naming both in plain words" do
      form = form!("Synthetic Keyed Clash Form")
      job!(guam, title: "Synthetic Night Loader", application_form_template: form,
                 custom_fields_json: [ { "key" => "shift", "label" => "Shift", "field_type" => "text" } ])

      patch_form(form, [ { key: "shift", label: "Which shift?", field_type: "text" } ])
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq(
        "The question \"Which shift?\" clashes with a question on the job \"Synthetic Night Loader\", which uses " \
        "this form. Remove the question and add it again (it then gets its own key), or remove it from that job first."
      )
      expect(response.parsed_body["message"]).not_to match(/field #|fields json/i)

      # Following the advice works: the question sent again without a key gets its own.
      patch_form(form, [ { label: "Which shift?", field_type: "text" } ])
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["application_form_template"]["fields_json"].map { |f| f["key"] }).to eq([ "which_shift" ])
    end

    it "retires a question's key when its kind of answer changes, so the new question never reuses it" do
      form = form!("Synthetic Retype Form", fields: [ { "key" => "weekends", "label" => "Weekends?", "field_type" => "yes_no", "required" => true } ])
      job = job!(guam, custom_fields_json: [ { "key" => "job_weekends", "label" => "Weekends?", "field_type" => "yes_no" } ])

      # The admin sends a retyped question without its key.
      patch_form(form, [ { label: "Weekends?", field_type: "text", required: true } ])
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["application_form_template"]["fields_json"].map { |f| f["key"] }).to eq([ "weekends_2" ])

      patch "/api/v1/admin/job_postings/#{job.id}", as: :json, headers: staff_headers(guam_hr),
            params: { job_posting: { custom_fields_json: [ { label: "Weekends?", field_type: "text" } ] } }
      expect(response).to have_http_status(:ok)
      expect(job.reload.custom_fields_json.map { |f| f["key"] }).to eq([ "job_weekends_2" ])
    end

    it "doesn't make keys for a question list far over the limit, and refuses it" do
      form = form!("Synthetic Huge Form")
      expect(CareersFieldValidator).not_to receive(:generate_key)
      patch_form(form, Array.new(500) { { label: "Shift", field_type: "text" } })
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("at most 25 questions")
    end

    it "refuses moving a job to a form that asks under the same key as one of the job's questions, in plain words" do
      form = form!("Synthetic Move Form", fields: [ { "key" => "shift", "label" => "Shift you can't work?", "field_type" => "text" } ])
      job = job!(guam, custom_fields_json: [
                   { "key" => "shift", "label" => "Preferred shift?", "field_type" => "text" },
                   { "key" => "weekends", "label" => "Weekends?", "field_type" => "yes_no" }
                 ])

      patch "/api/v1/admin/job_postings/#{job.id}", as: :json, headers: staff_headers(guam_hr),
            params: { job_posting: { application_form_template_id: form.id } }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq(
        "The question \"Preferred shift?\" on this job asks under the same key as a question on the form " \
        "\"Synthetic Move Form\". Remove it from this job and add it again, or pick another form."
      )
      # Nothing moved: the job keeps its form-less questions and keys.
      expect(job.reload).to have_attributes(application_form_template_id: nil)
      expect(job.custom_fields_json.map { |f| f["key"] }).to eq(%w[shift weekends])
    end

    it "refuses an application from a page loaded before the questions changed, and accepts a current one" do
      job = job!(guam, custom_fields_json: [ { "key" => "job_weekends", "label" => "Weekends?", "field_type" => "yes_no", "required" => true } ])
      get "/api/v1/public/jobs/#{job.slug}"
      loaded_version = response.parsed_body["job"]["form_version"]
      expect(loaded_version).to match(/\A\h{16}\z/)

      apply = lambda do |version, answer|
        post "/api/v1/public/jobs/#{job.slug}/applications", as: :json, params: {
          applicant_full_name: "Synthetic Stale", applicant_email: "stale-#{SecureRandom.hex(3)}@example.test",
          applicant_phone: "+1 (671) 000-0104", consent_attested: true, form_version: version,
          answers: { job_weekends: answer }
        }
      end

      # HR turns the yes/no question into a text question under a new key.
      patch "/api/v1/admin/job_postings/#{job.id}", as: :json, headers: staff_headers(guam_hr),
            params: { job_posting: { custom_fields_json: [ { label: "Weekends?", field_type: "text", required: true } ] } }
      expect(response).to have_http_status(:ok)

      apply.call(loaded_version, "yes")
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body).to include("code" => "form_changed", "message" => "This form was updated. Please check your answers.")
      expect(JobApplication.where(job_posting_id: job.id).count).to eq(0)

      get "/api/v1/public/jobs/#{job.slug}"
      current = response.parsed_body["job"]
      expect(current["form_version"]).not_to eq(loaded_version)
      key = current["effective_fields"].first["key"]
      post "/api/v1/public/jobs/#{job.slug}/applications", as: :json, params: {
        applicant_full_name: "Synthetic Current", applicant_email: "current@example.test",
        applicant_phone: "+1 (671) 000-0105", consent_attested: true, form_version: current["form_version"],
        answers: { key => "Most weekends" }
      }
      expect(response).to have_http_status(:created)
    end

    it "names the question in plain words when one can't be asked" do
      job = job!(guam)
      patch "/api/v1/admin/job_postings/#{job.id}", as: :json, headers: staff_headers(guam_hr),
            params: { job_posting: { custom_fields_json: [ { label: "Date of Birth", field_type: "text" } ] } }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq(
        "The question \"Date of Birth\" can't be asked: we never ask applicants for their birth date or age. " \
        "Change or remove it."
      )
    end

    it "makes a valid key from a one-letter or number-first question" do
      keys = CareersFieldValidator.normalize_fields(
        [ { "label" => "A", "field_type" => "text" }, { "label" => "?", "field_type" => "text" },
          { "label" => "9 to 5?", "field_type" => "yes_no" } ]
      ).map { |f| f["key"] }
      expect(keys).to eq(%w[question_a question question_9_to_5])
      expect(keys).to all(match(CareersFieldValidator::KEY_FORMAT))
      job_keys = CareersFieldValidator.normalize_fields([ { "label" => "A" } ], prefix: "job_").map { |f| f["key"] }
      expect(job_keys).to eq([ "job_question_a" ])
    end
  end

  describe "races and double clicks" do
    it "a made-up web address someone else took first gets a fresh one (up to 5 tries)" do
      source = job!(guam, title: "Synthetic Taken")
      calls = 0
      allow(JobPosting).to receive(:unique_slug_for).and_wrap_original do |original, *args, **kwargs|
        calls += 1
        calls == 1 ? "synthetic-taken" : original.call(*args, **kwargs)
      end

      post "/api/v1/admin/job_postings/#{source.id}/duplicate", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:created)
      expect(response.parsed_body["job_posting"]["slug"]).to eq("synthetic-taken-copy")
      expect(calls).to eq(2)
    end

    it "retries a database unique-index clash on a made-up address, and gives up after 5" do
      attempts = 0
      allow_any_instance_of(JobPosting).to receive(:save!).and_wrap_original do |original, *args|
        attempts += 1
        raise ActiveRecord::RecordNotUnique, "duplicate key value violates unique constraint \"index_job_postings_on_slug\"" if attempts < 3

        original.call(*args)
      end
      post "/api/v1/admin/job_postings", as: :json, headers: staff_headers(guam_hr), params: {
        job_posting: { branch_id: guam.id, title: "Synthetic Retry", employment_type: "full_time", summary: "S.", status: "draft" }
      }
      expect(response).to have_http_status(:created)
      expect(attempts).to eq(3)

      attempts = -100 # always clashes: exactly 5 tries, then slug_taken
      before = attempts
      post "/api/v1/admin/job_postings", as: :json, headers: staff_headers(guam_hr), params: {
        job_posting: { branch_id: guam.id, title: "Synthetic Retry", employment_type: "full_time", summary: "S.", status: "draft" }
      }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("slug_taken")
      expect(attempts - before).to eq(ApplicationRecord::FRESH_SLUG_ATTEMPTS)
    end

    it "gives up with slug_taken (not a validation error) when every made-up address is taken" do
      job!(guam, title: "Synthetic Always Taken")
      allow(JobPosting).to receive(:unique_slug_for).and_return("synthetic-always-taken")
      post "/api/v1/admin/job_postings", as: :json, headers: staff_headers(guam_hr), params: {
        job_posting: { branch_id: guam.id, title: "Other", employment_type: "full_time", summary: "S.", status: "draft" }
      }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("slug_taken")
      expect(JobPosting).to have_received(:unique_slug_for).exactly(5).times
    end

    it "turns a web-address clash on a form update into slug_taken" do
      form = ApplicationFormTemplate.create!(name: "Synthetic Clash Update", branch: guam, fields_json: [])
      allow_any_instance_of(ApplicationFormTemplate).to receive(:save!)
        .and_raise(ActiveRecord::RecordNotUnique, "duplicate key value violates unique constraint \"index_application_form_templates_on_slug\"")
      patch "/api/v1/admin/application_form_templates/#{form.id}", as: :json, headers: staff_headers(guam_hr),
            params: { application_form_template: { name: "Renamed" } }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("slug_taken")
    end

    it "says plainly when a web address the caller chose is taken" do
      job!(guam, title: "Synthetic Chosen", slug: "synthetic-chosen")
      post "/api/v1/admin/job_postings", as: :json, headers: staff_headers(guam_hr), params: {
        job_posting: { branch_id: guam.id, slug: "synthetic-chosen", title: "Other", employment_type: "full_time",
                       summary: "S.", status: "draft" }
      }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "slug_taken")
    end

    it "turns a form deleted mid-save into a plain refusal" do
      job = job!(guam)
      allow_any_instance_of(JobPosting).to receive(:save!).and_raise(ActiveRecord::InvalidForeignKey, "fk_rails_a7a88ceca3")
      patch "/api/v1/admin/job_postings/#{job.id}", as: :json, headers: staff_headers(guam_hr),
            params: { job_posting: { title: "Synthetic" } }
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "template_missing")
    end

    it "a job delete stopped by the applications foreign key is the same plain refusal" do
      job = job!(guam, status: "draft")
      allow_any_instance_of(JobPosting).to receive(:destroy!).and_raise(ActiveRecord::InvalidForeignKey, "fk_rails_f327a576fa")
      delete "/api/v1/admin/job_postings/#{job.id}", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "job_has_applications")
    end
  end

  describe "opening an application from an alert email" do
    it "matches a whole reference in SQL without decrypting names or using up the search budget" do
      job = job!(guam)
      target = application!(job, at: 2.days.ago)
      # A newer one and a one-application scan budget: a name scan would skip the target and say
      # so (limited), whatever columns it selects.
      application!(job)
      stub_const("Api::V1::Admin::JobApplicationsController::SEARCH_SCAN_LIMIT", 1)
      original_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      stub_const("Rack::Attack::APPLICATION_SEARCH_THROTTLE_LIMIT", 1)
      headers = staff_headers(guam_hr).merge("REMOTE_ADDR" => "203.0.113.93")
      3.times do
        scans = capture_queries(matching: /SELECT "job_applications"\."id", "job_applications"\."applicant_full_name"/) do
          get "/api/v1/admin/job_applications?q=#{target.public_reference.downcase}", headers: headers
        end
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body["job_applications"].map { |a| a["id"] }).to eq([ target.id ])
        expect(response.parsed_body["meta"]["search"]).to include("limited" => false)
        expect(scans).to be_empty
      end
    ensure
      Rack::Attack.cache.store = original_store
    end

    it "shows the last page when the page asked for is past the end" do
      job = job!(guam)
      3.times { application!(job) }
      get "/api/v1/admin/job_applications?job_posting_id=#{job.id}&per_page=2&page=9", headers: staff_headers(guam_hr)
      expect(response.parsed_body["meta"]).to include("page" => 2, "total_pages" => 2)
      expect(response.parsed_body["job_applications"].size).to eq(1)
    end
  end
end
