require "rails_helper"

# Slice C1-HR (Neon on #94): deletes that race a change to the same job. Real requests on their
# own thread and connection, committed data. The spec holds the job's row lock in its own
# transaction, starts the delete, waits until PostgreSQL shows it blocked behind the spec's
# backend (pg_blocking_pids), makes the racing change, and commits.
RSpec.describe "Careers delete races" do
  self.use_transactional_tests = false

  before do
    configure_test_clerk_jwks!
    # audit_logs is append-only, so this file doesn't leave committed audit rows behind.
    allow(AuditLog).to receive(:record!)
    tag = SecureRandom.hex(3)
    @branch = Branch.create!(slug: "c1hr-race-#{tag}", name: "C1HR Race", territory_code: "GU", timezone: "Pacific/Guam")
    @hr = staff_with_roles!([ "hr", { branch: @branch } ])
  end

  after do
    JobApplication.where(branch_id: @branch.id).delete_all
    PendingUpload.where(job_posting_id: JobPosting.where(branch_id: @branch.id).select(:id)).delete_all
    JobPosting.where(branch_id: @branch.id).delete_all
    ApplicationFormTemplate.where(branch_id: @branch.id).delete_all
    StaffRoleAssignment.where(staff_user_id: @hr.id).delete_all
    StaffUser.where(id: @hr.id).delete_all
    @branch.delete
  end

  def delete_request(path, method: "DELETE", payload: nil)
    env = Rack::MockRequest.env_for(
      "http://www.example.com#{path}", method: method, "HTTP_ACCEPT" => "application/json",
      "HTTP_AUTHORIZATION" => "Bearer #{build_staff_jwt(sub: @hr.clerk_user_id)}", "REMOTE_ADDR" => "203.0.113.62",
      **(payload ? { input: payload.to_json, "CONTENT_TYPE" => "application/json" } : {})
    )
    status, _headers, rack_body = Rails.application.call(env)
    body = +""
    rack_body.each { |part| body << part }
    rack_body.close if rack_body.respond_to?(:close)
    [ status, JSON.parse(body) ]
  end

  def waiting_on?(pid)
    ActiveRecord::Base.connection_pool.with_connection do |conn|
      conn.select_values(<<~SQL).any? { |list| list.to_s.delete("{}").split(",").map(&:to_i).include?(pid) }
        SELECT pg_blocking_pids(pid)::text FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND datname = current_database()
      SQL
    end
  end

  # Holds `posting`'s row lock on a connection of its own (the gate), runs `request` on its own
  # thread until it waits behind that lock, then runs `change` (SQL on the gate) and commits.
  # Returns the request's result.
  def race(posting, request, change, table: "job_postings")
    gate = ActiveRecord::Base.connection_pool.checkout
    pid = gate.select_value("SELECT pg_backend_pid()").to_i
    gate.begin_db_transaction
    racer = nil
    begin
      gate.execute("SELECT id FROM #{table} WHERE id = #{Integer(posting.id)} FOR UPDATE")
      racer = Thread.new { ActiveRecord::Base.connection_pool.with_connection { request.call } }
      deadline = Time.now + 15
      sleep 0.02 until waiting_on?(pid) || !racer.alive? || Time.now > deadline
      raise "the delete never waited on the job's row lock (#{racer.alive? ? 'still running' : racer.value.inspect})" unless waiting_on?(pid)

      change.call(gate)
    ensure
      gate.commit_db_transaction
      ActiveRecord::Base.connection_pool.checkin(gate)
      # Settled even when this raised, so the teardown never runs beside an unfinished request.
      racer && (racer.join(30) || racer.kill)
    end
    racer.value
  end

  def job!(status, template: nil)
    JobPosting.create!(branch: @branch, title: "Synthetic Race Job", employment_type: "full_time",
                       summary: "Synthetic summary.", status: status, application_form_template: template)
  end

  # CodeRabbit on #94: a job save read its form's keys from a copy loaded before a form edit
  # committed, so both could hand out the same key. The job now reads its form under FOR SHARE.
  it "a job question added while its form gains a question never takes the form's new key" do
    form = ApplicationFormTemplate.create!(name: "Synthetic Key Race Form", branch: @branch, fields_json: [])
    posting = job!("open", template: form)
    form_question = { "key" => "job_availability", "label" => "Job availability", "field_type" => "text", "required" => false }

    status, body = race(form,
                        lambda {
                          delete_request("/api/v1/admin/job_postings/#{posting.id}", method: "PATCH",
                                         payload: { job_posting: { custom_fields_json: [ { label: "Availability", field_type: "text" } ] } })
                        },
                        lambda { |gate|
                          gate.execute("UPDATE application_form_templates SET fields_json = " \
                                       "#{gate.quote([ form_question ].to_json)}::jsonb WHERE id = #{Integer(form.id)}")
                        },
                        table: "application_form_templates")

    expect(status).to eq(200)
    keys = body["job_posting"]["custom_fields_json"].map { |f| f["key"] }
    expect(keys).to eq([ "job_availability_2" ])
  end

  # CodeRabbit round 2: a job save used the form it loaded before locking the job, so a move to
  # another form committed meanwhile went unseen. The update now locks forms, then the job, and
  # starts over if the job moved.
  it "a job question added while someone moves the job to another form takes a key the new form doesn't use" do
    old_form = ApplicationFormTemplate.create!(name: "Synthetic Old Form", branch: @branch, fields_json: [])
    new_form = ApplicationFormTemplate.create!(
      name: "Synthetic New Form", branch: @branch,
      fields_json: [ { "key" => "job_shift", "label" => "Shift", "field_type" => "text" } ]
    )
    posting = job!("open", template: old_form)

    status, body = race(posting,
                        lambda {
                          delete_request("/api/v1/admin/job_postings/#{posting.id}", method: "PATCH",
                                         payload: { job_posting: { custom_fields_json: [ { label: "Shift", field_type: "text" } ] } })
                        },
                        lambda { |gate|
                          gate.execute("UPDATE job_postings SET application_form_template_id = #{Integer(new_form.id)} " \
                                       "WHERE id = #{Integer(posting.id)}")
                        })

    expect(status).to eq(200)
    expect(body["job_posting"]["application_form_template_id"]).to eq(new_form.id)
    expect(body["job_posting"]["custom_fields_json"].map { |f| f["key"] }).to eq([ "job_shift_2" ])
  end

  # Neon round 5: the branch check ran only before the job's row lock.
  it "a job moved to another island while its island's HR saves or deletes it is refused" do
    other = Branch.create!(slug: "c1hr-race-other-#{SecureRandom.hex(3)}", name: "C1HR Other", territory_code: "GU",
                           timezone: "Pacific/Guam")
    begin
      posting = job!("open")
      move = ->(gate) { gate.execute("UPDATE job_postings SET branch_id = #{Integer(other.id)} WHERE id = #{Integer(posting.id)}") }

      status, body = race(posting,
                          lambda {
                            delete_request("/api/v1/admin/job_postings/#{posting.id}", method: "PATCH",
                                           payload: { job_posting: { title: "Synthetic Renamed" } })
                          },
                          move)
      expect(status).to eq(403)
      expect(posting.reload).to have_attributes(title: "Synthetic Race Job", branch_id: other.id)

      posting.update_columns(branch_id: @branch.id)
      status, = race(posting, -> { delete_request("/api/v1/admin/job_postings/#{posting.id}") }, move)
      expect(status).to eq(403)
      expect(JobPosting.exists?(posting.id)).to be(true)
    ensure
      JobPosting.where(branch_id: other.id).delete_all
      other.delete
    end
  end

  it "a form deleted while its closed job is reopened is refused, never leaving an open job without its form" do
    form = ApplicationFormTemplate.create!(name: "Synthetic Race Form", branch: @branch, fields_json: [])
    posting = job!("closed", template: form)

    status, body = race(posting,
                        -> { delete_request("/api/v1/admin/application_form_templates/#{form.id}") },
                        ->(gate) { gate.execute("UPDATE job_postings SET status = 'open' WHERE id = #{Integer(posting.id)}") })

    expect(status).to eq(422)
    expect(body["code"]).to eq("template_in_use")
    expect(ApplicationFormTemplate.exists?(form.id)).to be(true)
    expect(posting.reload).to have_attributes(status: "open", application_form_template_id: form.id)
  end

  # Neon round 2: a delete locks the job, then deletes its pending uploads; an application with an
  # attachment used to lock its pending upload first, then wait on the job for its INSERT, and the
  # two deadlocked. The submit now takes the job's FOR KEY SHARE lock first (parent before child).
  it "a job deleted while someone submits with an attachment never deadlocks, and the submit is told the job closed" do
    posting = job!("open")
    pending = PendingUpload.create!(
      job_posting: posting, token_digest: PendingUpload.digest_token(PendingUpload.generate_raw_token),
      incoming_object_key: "incoming/#{SecureRandom.uuid}.pdf", original_filename: "synthetic.pdf",
      declared_content_type: "application/pdf", declared_byte_size: 1000, status: "pending",
      expires_at: 1.hour.from_now
    )
    verified = ApplicantDocumentAttacher::VerifiedUpload.new(pending_upload: pending, verification: nil, etag: "x")
    allow(ApplicantDocumentAttacher).to receive(:verify_all_pending_uploads!).and_return([ verified ])
    allow(PrivateDocumentStorage).to receive(:delete_object)
    application = JobApplication.new(
      job_posting: posting, branch: @branch, applicant_full_name: "Synthetic Attacher",
      applicant_email: "attacher@example.test", applicant_phone: "+1 (671) 000-0103",
      answers_json: [], consent_attested: true, consent_attested_at: Time.current,
      privacy_notice_version: "2026-12-v1", retain_until: 12.months.from_now
    )

    submit = lambda do
      ApplicantDocumentAttacher.save_with_documents!(application: application, job: posting, raw_tokens: [ "token" ])
      :saved
    rescue ApplicantDocumentAttacher::AttachmentError => e
      e.code
    end
    # The gate is the delete: the job's row lock (held), then its pending uploads, then the job.
    result = race(posting, submit, lambda { |gate|
      gate.execute("DELETE FROM pending_uploads WHERE job_posting_id = #{Integer(posting.id)}")
      gate.execute("DELETE FROM job_postings WHERE id = #{Integer(posting.id)}")
    })

    expect(result).to eq("job_not_open")
    expect(JobPosting.exists?(posting.id)).to be(false)
    expect(JobApplication.where(branch_id: @branch.id).count).to eq(0)
  end

  it "a job deleted while someone applies is refused, and the application stays" do
    posting = job!("open")
    # The racing application is a copy of one on another job, inserted on the gate (the model
    # would wait on the gate's own lock).
    donor = JobApplication.create!(
      job_posting: job!("open"), branch: @branch, applicant_full_name: "Synthetic Racer",
      applicant_email: "racer@example.test", applicant_phone: "+1 (671) 000-0102",
      answers_json: [], consent_attested: true, consent_attested_at: Time.current,
      privacy_notice_version: "2026-12-v1", retain_until: 12.months.from_now
    )
    columns = JobApplication.column_names - %w[id job_posting_id public_reference]
    copy_sql = "INSERT INTO job_applications (job_posting_id, public_reference, #{columns.join(', ')}) " \
               "SELECT #{Integer(posting.id)}, 'APP-20261211-RACE#{SecureRandom.hex(2).upcase}', #{columns.join(', ')} " \
               "FROM job_applications WHERE id = #{Integer(donor.id)}"

    status, body = race(posting,
                        -> { delete_request("/api/v1/admin/job_postings/#{posting.id}") },
                        ->(gate) { gate.execute(copy_sql) })

    expect(status).to eq(422)
    expect(body["code"]).to eq("job_has_applications")
    expect(JobPosting.exists?(posting.id)).to be(true)
    expect(JobApplication.where(job_posting_id: posting.id).count).to eq(1)
  end
end
