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
    JobPosting.where(branch_id: @branch.id).delete_all
    ApplicationFormTemplate.where(branch_id: @branch.id).delete_all
    StaffRoleAssignment.where(staff_user_id: @hr.id).delete_all
    StaffUser.where(id: @hr.id).delete_all
    @branch.delete
  end

  def delete_request(path)
    env = Rack::MockRequest.env_for(
      "http://www.example.com#{path}", method: "DELETE", "HTTP_ACCEPT" => "application/json",
      "HTTP_AUTHORIZATION" => "Bearer #{build_staff_jwt(sub: @hr.clerk_user_id)}", "REMOTE_ADDR" => "203.0.113.62"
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
  def race(posting, request, change)
    gate = ActiveRecord::Base.connection_pool.checkout
    pid = gate.select_value("SELECT pg_backend_pid()").to_i
    gate.begin_db_transaction
    racer = nil
    begin
      gate.execute("SELECT id FROM job_postings WHERE id = #{Integer(posting.id)} FOR UPDATE")
      racer = Thread.new { ActiveRecord::Base.connection_pool.with_connection { request.call } }
      deadline = Time.now + 15
      sleep 0.02 until waiting_on?(pid) || !racer.alive? || Time.now > deadline
      raise "the delete never waited on the job's row lock (#{racer.alive? ? 'still running' : racer.value.inspect})" unless waiting_on?(pid)

      change.call(gate)
    ensure
      gate.commit_db_transaction
      ActiveRecord::Base.connection_pool.checkin(gate)
    end
    racer.join(30) || racer.kill
    racer.value
  end

  def job!(status, template: nil)
    JobPosting.create!(branch: @branch, title: "Synthetic Race Job", employment_type: "full_time",
                       summary: "Synthetic summary.", status: status, application_form_template: template)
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
