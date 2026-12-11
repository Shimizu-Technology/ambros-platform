require "rails_helper"

# Slice I1 (CodeRabbit on #92): two staff change who has an inquiry at the same moment. Without
# the row lock, an unassign (Assigned → New, nobody) and an assign-to-Y that both read "Assigned
# to X" could each write only their own columns and leave "New" with Y on it. Real requests on
# separate threads and connections, committed data. The spec holds the inquiry's row lock first,
# starts the racers one at a time (the next only once PostgreSQL shows the previous one blocked
# behind the spec's backend, by pg_blocking_pids), then releases them together.
RSpec.describe "Inquiry assignment races" do
  self.use_transactional_tests = false

  before do
    configure_test_clerk_jwks!
    # audit_logs is append-only, so this file doesn't leave committed audit rows behind.
    allow(AuditLog).to receive(:record!)
    @staff = []
    @inquiries = []
    @branches = []
  end

  after do
    NotificationDelivery.where(subject_id: @inquiries.map(&:id), alert_kind: "inquiry_assigned").delete_all
    Inquiry.where(id: @inquiries.map(&:id)).delete_all
    StaffRoleAssignment.where(staff_user_id: @staff.map(&:id)).delete_all
    StaffUser.where(id: @staff.map(&:id)).delete_all
    Branch.where(id: @branches.map(&:id)).delete_all
  end

  def staff!(role, branch: nil)
    staff_with_roles!([ role, { branch: branch } ]).tap { |user| @staff << user }
  end

  def patch_request(actor, inquiry, payload)
    env = Rack::MockRequest.env_for(
      "http://www.example.com/api/v1/admin/inquiries/#{inquiry.id}",
      method: "PATCH", input: { inquiry: payload }.to_json,
      "CONTENT_TYPE" => "application/json", "HTTP_ACCEPT" => "application/json",
      "HTTP_AUTHORIZATION" => "Bearer #{build_staff_jwt(sub: actor.clerk_user_id)}", "REMOTE_ADDR" => "203.0.113.61"
    )
    status, _headers, rack_body = Rails.application.call(env)
    rack_body.close if rack_body.respond_to?(:close)
    status
  end

  # Racers whose lock wait traces back to the spec's own backend (pg_blocking_pids). The first
  # racer waits on the gate; the next waits in line behind the first, so the chain is followed.
  def blocked_by(gate_pid)
    rows = ActiveRecord::Base.connection_pool.with_connection do |conn|
      conn.select_rows(<<~SQL)
        SELECT pid, pg_blocking_pids(pid)::text FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND datname = current_database()
      SQL
    end
    blockers = rows.to_h { |pid, list| [ pid.to_i, list.to_s.delete("{}").split(",").map(&:to_i) ] }
    chain = [ Integer(gate_pid) ]
    loop do
      more = blockers.select { |pid, by| !chain.include?(pid) && by.intersect?(chain) }.keys
      break if more.empty?

      chain.concat(more)
    end
    chain.size - 1
  end

  # Holds the inquiry's row lock on a connection of its own, starts each request on its own
  # thread once the previous one shows up blocked behind it, then commits and joins them all.
  def race_behind_row_lock(inquiry, requests)
    gate = ActiveRecord::Base.connection_pool.checkout
    gate_pid = gate.select_value("SELECT pg_backend_pid()").to_i
    gate.begin_db_transaction
    gate.execute("SELECT id FROM inquiries WHERE id = #{Integer(inquiry.id)} FOR UPDATE")
    threads = []
    blocked_seen = 0
    begin
      requests.each_with_index do |request, index|
        threads << Thread.new do
          ActiveRecord::Base.connection_pool.with_connection { [ :ok, request.call ] }
        rescue Exception => e # rubocop:disable Lint/RescueException
          [ :error, e ]
        end
        deadline = Time.now + 15
        sleep 0.02 until blocked_by(gate_pid) > index || Time.now > deadline
        blocked_seen = blocked_by(gate_pid)
        if blocked_seen <= index
          finished = threads.last.alive? ? "still running" : threads.last.value.inspect.first(300)
          raise "racer #{index + 1} never queued behind the row lock (#{finished})"
        end
      end
    ensure
      gate.commit_db_transaction
      ActiveRecord::Base.connection_pool.checkin(gate)
      threads.each { |thread| thread.join(30) || thread.kill }
    end
    outcomes = threads.map(&:value)
    error = outcomes.find { |kind, _| kind == :error }
    raise error.last if error

    [ outcomes.map(&:last), blocked_seen ]
  end

  it "an unassign racing an assign-to-Y never leaves New with Y on it" do
    branch = Branch.create!(slug: "i1-race-#{SecureRandom.hex(3)}", name: "I1 Race", territory_code: "GU",
                            timezone: "Pacific/Guam").tap { |b| @branches << b }
    owner = staff!("owner")
    x = staff!("inquiries-desk", branch: branch)
    y = staff!("inquiries-desk", branch: branch)
    inquiry = Inquiry.create!(kind: "general", branch: branch, contact_name: "Synthetic Buyer",
                              contact_email: "race-#{SecureRandom.hex(3)}@example.test", message: "Synthetic race",
                              status: "assigned", assigned_to_staff_user: x).tap { |i| @inquiries << i }

    # Both requests read "Assigned to X" before either writes; the unassign goes first.
    statuses, blocked = race_behind_row_lock(inquiry, [
      -> { patch_request(owner, inquiry, { assigned_to_staff_user_id: nil }) },
      -> { patch_request(owner, inquiry, { assigned_to_staff_user_id: y.id }) }
    ])

    expect(blocked).to eq(2), "both racers should have waited on the inquiry's row lock"
    expect(statuses).to eq([ 200, 200 ])
    final = Inquiry.find(inquiry.id)
    expect([ final.status, final.assigned_to_staff_user_id ]).to be_in([ [ "assigned", y.id ], [ "new", nil ] ])
    expect([ final.status, final.assigned_to_staff_user_id ]).not_to eq([ "new", y.id ])
    # The assign ran second on the fresh row (New, nobody), so it moved it to Assigned.
    expect(final).to have_attributes(status: "assigned", assigned_to_staff_user_id: y.id)
  end
end
