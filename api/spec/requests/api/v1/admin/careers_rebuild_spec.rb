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

      empty = job!(guam)
      delete "/api/v1/admin/job_postings/#{empty.id}", headers: staff_headers(guam_hr)
      expect(response).to have_http_status(:ok)
      expect(JobPosting.exists?(empty.id)).to be(false)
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
      expect(job.custom_fields_json.map { |f| f["key"] }).to eq([ "shift_2" ])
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
end
