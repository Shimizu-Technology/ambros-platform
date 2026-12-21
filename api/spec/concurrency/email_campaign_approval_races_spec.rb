require "rails_helper"

RSpec.describe "Email campaign approval concurrency" do
  self.use_transactional_tests = false

  before do
    configure_test_clerk_jwks!
    allow(AuditLog).to receive(:record!)
    @staff = []
    @author = staff!("owner")
    @campaign = EmailCampaign.create!(subject: "Sample", body_markdown: "Message", segment: { "kind" => "all_opted_in" },
                                      status: "awaiting_approval", created_by_staff_user: @author,
                                      submitted_by_staff_user: @author, submitted_at: Time.current)
  end

  after do
    EmailCampaign.where(id: @campaign&.id).delete_all
    StaffRoleAssignment.where(staff_user_id: @staff.map(&:id)).delete_all
    StaffUser.where(id: @staff.map(&:id)).delete_all
  end

  def staff!(role)
    staff_with_roles!(role).tap { |user| @staff << user }
  end

  def approve(user)
    env = Rack::MockRequest.env_for(
      "http://www.example.com/api/v1/admin/email_campaigns/#{@campaign.id}/approve",
      method: "POST", input: { lock_version: @campaign.lock_version }.to_json,
      "CONTENT_TYPE" => "application/json", "HTTP_ACCEPT" => "application/json",
      "HTTP_AUTHORIZATION" => "Bearer #{build_staff_jwt(sub: user.clerk_user_id, mfa: true)}", "REMOTE_ADDR" => "203.0.113.41"
    )
    status, _, body = Rails.application.call(env)
    text = +""
    body.each { |chunk| text << chunk }
    [ status, JSON.parse(text)["code"] ]
  ensure
    body&.close if body.respond_to?(:close)
  end

  # Hold the contested lock until PostgreSQL confirms that each request is waiting.
  def queue_approvals(*users)
    threads = []
    ActiveRecord::Base.transaction do
      yield
      users.each do |user|
        started = Queue.new
        threads << Thread.new do
          ActiveRecord::Base.connection_pool.with_connection do |connection|
            started << connection.select_value("SELECT pg_backend_pid()")
            approve(user)
          end
        end
        pid = started.pop(timeout: 10) || raise("request did not start")
        deadline = Process.clock_gettime(Process::CLOCK_MONOTONIC) + 15
        until ActiveRecord::Base.connection.select_value("SELECT cardinality(pg_blocking_pids(#{Integer(pid)})) > 0")
          raise "approval did not wait for the lock" if !threads.last.alive? || Process.clock_gettime(Process::CLOCK_MONOTONIC) > deadline

          sleep 0.01
        end
      end
    end
    threads.map { |thread| thread.join(30)&.value || raise("request timed out") }
  ensure
    threads.each { |thread| thread.join(5) || (thread.kill && thread.join) }
  end

  it "allows just one of two simultaneous approvals of the same version" do
    first = staff!("current-guam-marketing")
    second = staff!("current-guam-marketing")
    results = queue_approvals(first, second) { EmailCampaign.lock.find(@campaign.id) }
    expect(results).to contain_exactly([ 200, nil ], [ 409, "wrong_status" ])
    expect([ first.id, second.id ]).to include(@campaign.reload.approved_by_staff_user_id)
  end

  it "refuses a solo Owner after a concurrent grant creates a second approver" do
    reviewer = staff!("read-only")
    results = queue_approvals(@author) do
      StaffAccessAdmin.lock!
      reviewer.staff_role_assignments.create!(staff_role: StaffRoleDefaults.role!("current-guam-marketing"))
    end
    expect(results).to eq([ [ 409, "own_campaign" ] ])
    expect(@campaign.reload.status).to eq("awaiting_approval")
    expect(@campaign.approved_by_staff_user_id).to be_nil
  end
end
