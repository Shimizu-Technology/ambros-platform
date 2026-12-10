require "rails_helper"

# Spec §3a race specs: Owner-only actions take an advisory lock, then reload the acting person
# inside it and re-check they are still an active Owner. Real requests on separate threads and
# connections, committed data. The spec holds the same advisory lock first, queues the racers
# behind it in a known order (it waits until PostgreSQL shows each one blocked), then releases.
RSpec.describe "Owner removal races" do
  self.use_transactional_tests = false

  before do
    configure_test_clerk_jwks!
    # audit_logs is append-only, so this file doesn't leave committed audit rows behind.
    allow(AuditLog).to receive(:record!)
    @owners = []
  end

  after do
    StaffUser.where(id: @owners.map(&:id)).delete_all
  end

  def owner!(tag)
    user = StaffUser.create!(email: "race-#{tag}-#{SecureRandom.hex(3)}@example.test", full_name: "Synthetic Race #{tag}",
                             clerk_user_id: "user_race_#{tag}_#{SecureRandom.hex(3)}", mfa_verified_at: Time.current)
    user.staff_role_assignments.create!(staff_role: StaffRoleDefaults.owner_role)
    @owners << user
    user
  end

  def token_for(user)
    build_staff_jwt(sub: user.clerk_user_id, mfa: true)
  end

  def remove_owner_request(actor, target)
    body = { role_assignments: [ { role_slug: "read-only" } ] }.to_json
    env = Rack::MockRequest.env_for(
      "http://www.example.com/api/v1/admin/staff_users/#{target.id}",
      method: "PATCH", input: body,
      "CONTENT_TYPE" => "application/json", "HTTP_ACCEPT" => "application/json",
      "HTTP_AUTHORIZATION" => "Bearer #{token_for(actor)}", "REMOTE_ADDR" => "203.0.113.41"
    )
    status, _headers, rack_body = Rails.application.call(env)
    text = +""
    rack_body.each { |chunk| text << chunk }
    rack_body.close if rack_body.respond_to?(:close)
    [ status, (JSON.parse(text) rescue {}) ]
  end

  def mfa_switch_request(actor, enabled)
    env = Rack::MockRequest.env_for(
      "http://www.example.com/api/v1/admin/staff_security_settings",
      method: "PATCH", input: { require_staff_mfa: enabled }.to_json,
      "CONTENT_TYPE" => "application/json", "HTTP_ACCEPT" => "application/json",
      "HTTP_AUTHORIZATION" => "Bearer #{token_for(actor)}", "REMOTE_ADDR" => "203.0.113.42"
    )
    status, _headers, rack_body = Rails.application.call(env)
    text = +""
    rack_body.each { |chunk| text << chunk }
    rack_body.close if rack_body.respond_to?(:close)
    [ status, (JSON.parse(text) rescue {}) ]
  end

  def lock_waiters
    ActiveRecord::Base.connection.select_value(<<~SQL).to_i
      SELECT count(*) FROM pg_locks
      WHERE locktype = 'advisory' AND NOT granted AND objid = #{StaffAccessAdmin::LOCK_KEY}
    SQL
  end

  def wait_for_waiters(count, timeout = 15)
    deadline = Time.now + timeout
    sleep 0.02 until lock_waiters >= count || Time.now > deadline
    raise "only #{lock_waiters} racer(s) queued on the Owner lock" if lock_waiters < count
  end

  # Starts each request in order, each only once the previous one is queued on the lock, then
  # releases the lock so they run in that order. Returns [status, body] per request.
  def race_in_order(*requests)
    gate = ActiveRecord::Base.connection
    gate.execute("SELECT pg_advisory_lock(#{StaffAccessAdmin::LOCK_KEY})")
    threads = []
    failure = nil
    begin
      requests.each_with_index do |request, index|
        threads << Thread.new do
          # Each racer reports its own error instead of raising out of join.
          ActiveRecord::Base.connection_pool.with_connection { [ :ok, request.call ] }
        rescue Exception => e # rubocop:disable Lint/RescueException
          [ :error, e ]
        end
        wait_for_waiters(index + 1)
      end
    rescue StandardError => e
      failure = e
    ensure
      # Release the gate, then drain every started racer on every exit path, so fixture teardown
      # never runs under a live request; a killed racer is joined again until it has finished.
      gate.execute("SELECT pg_advisory_unlock(#{StaffAccessAdmin::LOCK_KEY})")
      threads.each do |thread|
        next if thread.join(30)

        failure ||= RuntimeError.new("a racer did not finish within 30s (possible deadlock)")
        thread.kill
        thread.join
      end
    end

    outcomes = threads.map { |thread| thread.value || [ :error, RuntimeError.new("racer was killed") ] }
    failure ||= outcomes.find { |kind, _| kind == :error }&.last
    raise failure if failure

    outcomes.map(&:last)
  end

  it "two Owners removing each other: one 200, one 403, one active Owner left" do
    a = owner!("a")
    b = owner!("b")

    (a_status, _), (b_status, b_body) = race_in_order(
      -> { remove_owner_request(a, b) },
      -> { remove_owner_request(b, a) }
    )

    expect(a_status).to eq(200)
    expect(b_status).to eq(403)
    expect(b_body["code"]).to eq("owner_required")
    expect(StaffUser.active_owners.where(id: [ a.id, b.id ]).pluck(:id)).to eq([ a.id ])
  end

  it "three Owners, A removes B while B removes C: B's request gets 403" do
    a = owner!("a")
    b = owner!("b")
    c = owner!("c")

    (a_status, _), (b_status, b_body) = race_in_order(
      -> { remove_owner_request(a, b) },
      -> { remove_owner_request(b, c) }
    )

    expect(a_status).to eq(200)
    expect(b_status).to eq(403)
    expect(b_body["code"]).to eq("owner_required")
    expect(StaffUser.active_owners.where(id: [ a.id, b.id, c.id ]).pluck(:id)).to contain_exactly(a.id, c.id)
  end

  it "an Owner removed while waiting on the lock can't turn on two-step sign-in: 403, the switch stays off" do
    StaffSecuritySetting.ensure_defaults!.update!(require_staff_mfa: false, updated_by_staff_user: nil)
    a = owner!("a")
    b = owner!("b")

    (a_status, _), (b_status, b_body) = race_in_order(
      -> { remove_owner_request(a, b) },
      -> { mfa_switch_request(b, true) }
    )

    expect(a_status).to eq(200)
    expect(b_status).to eq(403)
    expect(b_body["code"]).to eq("owner_required")
    expect(StaffSecuritySetting.require_staff_mfa?).to be(false)
  ensure
    StaffSecuritySetting.update_all(require_staff_mfa: false, updated_by_staff_user_id: nil)
  end
end
