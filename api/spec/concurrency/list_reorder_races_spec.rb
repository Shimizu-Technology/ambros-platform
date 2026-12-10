require "rails_helper"

# Admin UX slice 1d race spec: two browser tabs reorder the same list at once. Both loaded the
# same order; whichever request runs second must get 409 `list_changed` (and change nothing)
# instead of silently overwriting the first. Real requests on separate threads and connections,
# committed data. The spec holds the list's advisory lock first, queues both racers behind it in a
# known order (it waits until PostgreSQL shows each one blocked), then releases.
RSpec.describe "List reorder races" do
  self.use_transactional_tests = false

  before do
    configure_test_clerk_jwks!
    # audit_logs is append-only, so this file doesn't leave committed audit rows behind.
    allow(AuditLog).to receive(:record!)
    @staff = []
    @profiles = []
    @desks = []
    @branches = []
    # Leadership is one global list, so the race reorders rows other specs or seeds left behind;
    # their positions are put back afterwards.
    @seed_positions = LeadershipProfile.pluck(:id, :position).to_h
  end

  after do
    @seed_positions.each { |id, position| LeadershipProfile.where(id: id).update_all(position: position) }
    ContactDesk.where(id: @desks.map(&:id)).delete_all
    Branch.where(id: @branches.map(&:id)).delete_all
    LeadershipProfile.where(id: @profiles.map(&:id)).delete_all
    StaffRoleAssignment.where(staff_user_id: @staff.map(&:id)).delete_all
    StaffUser.where(id: @staff.map(&:id)).delete_all
  end

  def editor!
    sub = "user_reorder_race_#{SecureRandom.hex(4)}"
    user = StaffUser.create!(email: "#{sub}@example.test", full_name: "Synthetic Race Editor", clerk_user_id: sub)
    LegacyStaffRoles.assign_role!(user, "ambros-site-editor")
    @staff << user
    user
  end

  def reorder_request(actor, path, payload)
    env = Rack::MockRequest.env_for(
      "http://www.example.com#{path}",
      method: "PATCH", input: payload.to_json,
      "CONTENT_TYPE" => "application/json", "HTTP_ACCEPT" => "application/json",
      "HTTP_AUTHORIZATION" => "Bearer #{build_staff_jwt(sub: actor.clerk_user_id)}", "REMOTE_ADDR" => "203.0.113.51"
    )
    status, _headers, rack_body = Rails.application.call(env)
    text = +""
    rack_body.each { |chunk| text << chunk }
    rack_body.close if rack_body.respond_to?(:close)
    [ status, (JSON.parse(text) rescue {}) ]
  end

  def lock_key(list, scope_id = 0)
    ListReorder.lock_keys(list, scope_id)
  end

  # Two-key advisory locks show classid = key1, objid = key2 in pg_locks.
  def lock_waiters(key)
    ActiveRecord::Base.connection.select_value(<<~SQL).to_i
      SELECT count(*) FROM pg_locks
      WHERE locktype = 'advisory' AND NOT granted
        AND classid = #{key[0]} AND objid = #{key[1]} AND objsubid = 2
    SQL
  end

  def wait_for_waiters(key, count, timeout = 15)
    deadline = Time.now + timeout
    sleep 0.02 until lock_waiters(key) >= count || Time.now > deadline
    raise "only #{lock_waiters(key)} racer(s) queued on the list lock" if lock_waiters(key) < count
  end

  def race_in_order(key, *requests)
    gate = ActiveRecord::Base.connection
    gate.execute("SELECT pg_advisory_lock(#{key[0]}, #{key[1]})")
    threads = []
    failure = nil
    begin
      requests.each_with_index do |request, index|
        threads << Thread.new do
          ActiveRecord::Base.connection_pool.with_connection { [ :ok, request.call ] }
        rescue Exception => e # rubocop:disable Lint/RescueException
          [ :error, e ]
        end
        wait_for_waiters(key, index + 1)
      end
    rescue StandardError => e
      failure = e
    ensure
      gate.execute("SELECT pg_advisory_unlock(#{key[0]}, #{key[1]})")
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

  it "two tabs reorder Leadership at once: the first wins, the second gets 409 list_changed" do
    tag = SecureRandom.hex(3)
    a, b, c = %w[a b c].each_with_index.map do |letter, index|
      LeadershipProfile.create!(slug: "race-#{letter}-#{tag}", name: "Synthetic #{letter}", title: "Title",
                                position: 90_000 + (index * 10)).tap { |profile| @profiles << profile }
    end
    seen = LeadershipProfile.ordered.pluck(:id)
    expect(seen.last(3)).to eq([ a.id, b.id, c.id ])
    tab_one = seen - [ c.id ]
    tab_one.unshift(c.id)
    tab_two = seen - [ b.id ]
    tab_two.push(b.id)
    first_editor = editor!
    second_editor = editor!

    (first_status, _), (second_status, second_body) = race_in_order(
      lock_key(:leadership_profiles),
      -> { reorder_request(first_editor, "/api/v1/admin/leadership_profiles/reorder", ids: tab_one, expected_ids: seen) },
      -> { reorder_request(second_editor, "/api/v1/admin/leadership_profiles/reorder", ids: tab_two, expected_ids: seen) }
    )

    expect(first_status).to eq(200)
    expect(second_status).to eq(409)
    expect(second_body["code"]).to eq("list_changed")
    expect(LeadershipProfile.ordered.pluck(:id)).to eq(tab_one)
  end

  # The id is also sent as padded text, which Active Record casts to the same island.
  [ :integer, :padded_text ].each do |form|
    it "a desk moving to another island (id as #{form}) takes that island's list lock before locking the desk row" do
      tag = SecureRandom.hex(3)
      from, to = %w[from to].each_with_index.map do |name, index|
        Branch.create!(slug: "race-#{name}-#{tag}", name: "Race #{name}", territory_code: "GU", timezone: "Pacific/Guam",
                       sort_order: 95 + index, active: true).tap { |branch| @branches << branch }
      end
      desk = ContactDesk.create!(slug: "race-move-#{tag}", name: "Race move", branch: from, email: "move@example.test",
                                 position: 10).tap { |d| @desks << d }
      mover = editor!
      key = lock_key(:contact_desks, to.id)
      gate = ActiveRecord::Base.connection
      gate.execute("SELECT pg_advisory_lock(#{key[0]}, #{key[1]})")
      thread = Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do
          env = Rack::MockRequest.env_for(
            "http://www.example.com/api/v1/admin/contact_desks/#{desk.id}",
            method: "PATCH", input: { contact_desk: { branch_id: form == :integer ? to.id : " #{to.id} " } }.to_json,
            "CONTENT_TYPE" => "application/json", "HTTP_ACCEPT" => "application/json",
            "HTTP_AUTHORIZATION" => "Bearer #{build_staff_jwt(sub: mover.clerk_user_id)}", "REMOTE_ADDR" => "203.0.113.52"
          )
          Rails.application.call(env).first
        end
      end
      row_free = nil
      begin
        wait_for_waiters(key, 1)
        # While the move waits on the island lock, it must not already hold the desk row (the
        # opposite order is what lets two moves and two reorders deadlock).
        gate.transaction do
          row_free = begin
            gate.select_value("SELECT id FROM contact_desks WHERE id = #{desk.id} FOR UPDATE NOWAIT")
            true
          rescue ActiveRecord::LockWaitTimeout, ActiveRecord::StatementInvalid
            false
          end
          raise ActiveRecord::Rollback
        end
      ensure
        gate.execute("SELECT pg_advisory_unlock(#{key[0]}, #{key[1]})")
      end
      expect(thread.join(30)&.value).to eq(200)
      expect(row_free).to be(true)
      expect(desk.reload.branch_id).to eq(to.id)
    end
  end

  it "two desks crossing between islands at the int4 limit both move (no deadlock)" do
    tag = SecureRandom.hex(3)
    guam, saipan = %w[g s].each_with_index.map do |name, index|
      Branch.create!(slug: "race-int-#{name}-#{tag}", name: "Race int #{name}", territory_code: "GU",
                     timezone: "Pacific/Guam", sort_order: 97 + index, active: true).tap { |branch| @branches << branch }
    end
    # Each island: one desk at the limit plus one ordinary desk.
    x = ContactDesk.create!(slug: "race-x-#{tag}", name: "Race x", branch: guam, email: "x@example.test",
                            position: ListReorder::INT4_MAX).tap { |d| @desks << d }
    y = ContactDesk.create!(slug: "race-y-#{tag}", name: "Race y", branch: saipan, email: "y@example.test",
                            position: ListReorder::INT4_MAX).tap { |d| @desks << d }
    [ guam, saipan ].each_with_index do |branch, index|
      @desks << ContactDesk.create!(slug: "race-o#{index}-#{tag}", name: "Race other", branch: branch,
                                    email: "o#{index}@example.test", position: 10)
    end
    first_mover = editor!
    second_mover = editor!
    move = lambda do |actor, desk, branch|
      env = Rack::MockRequest.env_for(
        "http://www.example.com/api/v1/admin/contact_desks/#{desk.id}",
        method: "PATCH", input: { contact_desk: { branch_id: branch.id } }.to_json,
        "CONTENT_TYPE" => "application/json", "HTTP_ACCEPT" => "application/json",
        "HTTP_AUTHORIZATION" => "Bearer #{build_staff_jwt(sub: actor.clerk_user_id)}", "REMOTE_ADDR" => "203.0.113.53"
      )
      Rails.application.call(env).first
    end

    # Load the classes the moves use before they start: two request threads loading a class
    # for the first time while one already waits on an island lock would stall on Rails' code
    # loading lock instead of on the island locks this spec is about.
    [ Api::V1::Admin::ContactDesksController, Api::V1::Admin::ListReordering, ListReorder ].each(&:name)
    [ first_mover, second_mover ].each do |actor|
      env = Rack::MockRequest.env_for(
        "http://www.example.com/api/v1/admin/contact_desks", method: "GET", "HTTP_ACCEPT" => "application/json",
        "HTTP_AUTHORIZATION" => "Bearer #{build_staff_jwt(sub: actor.clerk_user_id)}", "REMOTE_ADDR" => "203.0.113.53"
      )
      expect(Rails.application.call(env).first).to eq(200)
    end

    # Hold both island locks so the two moves start together, each on the other's island.
    gate = ActiveRecord::Base.connection
    keys = [ lock_key(:contact_desks, saipan.id), lock_key(:contact_desks, guam.id) ]
    keys.each { |key| gate.execute("SELECT pg_advisory_lock(#{key[0]}, #{key[1]})") }
    threads = [
      Thread.new { ActiveRecord::Base.connection_pool.with_connection { move.call(first_mover, x, saipan) } },
      Thread.new { ActiveRecord::Base.connection_pool.with_connection { move.call(second_mover, y, guam) } }
    ]
    begin
      # Give both request threads a moment to start before polling for them (polling at once
      # can starve their first queries); then wait until PostgreSQL shows each one queued.
      sleep 1
      keys.each { |key| wait_for_waiters(key, 1) }
    ensure
      keys.each { |key| gate.execute("SELECT pg_advisory_unlock(#{key[0]}, #{key[1]})") }
    end
    statuses = threads.map { |thread| thread.join(30)&.value }

    expect(statuses).to eq([ 200, 200 ])
    expect([ x.reload.branch_id, y.reload.branch_id ]).to eq([ saipan.id, guam.id ])
    # Each arrived last on its new island.
    expect(ContactDesk.where(branch: saipan).order(:position, :id).last).to eq(x)
    expect(ContactDesk.where(branch: guam).order(:position, :id).last).to eq(y)
  end

  it "two tabs reorder the same island's desks at once: the second gets 409 list_changed" do
    tag = SecureRandom.hex(3)
    guam = Branch.create!(slug: "race-guam-#{tag}", name: "Race Guam", territory_code: "GU", timezone: "Pacific/Guam",
                          sort_order: 90, active: true).tap { |branch| @branches << branch }
    desks = %w[one two three].each_with_index.map do |name, index|
      ContactDesk.create!(slug: "race-#{name}-#{tag}", name: "Race #{name}", branch: guam,
                          email: "race-#{name}@example.test", position: (index + 1) * 10).tap { |desk| @desks << desk }
    end
    seen = desks.map(&:id)
    path = "/api/v1/admin/contact_desks/reorder"
    first_editor = editor!
    second_editor = editor!

    (first_status, _), (second_status, second_body) = race_in_order(
      lock_key(:contact_desks, guam.id),
      -> { reorder_request(first_editor, path, branch_id: guam.id, ids: seen.reverse, expected_ids: seen) },
      -> { reorder_request(second_editor, path, branch_id: guam.id, ids: seen.rotate, expected_ids: seen) }
    )

    expect(first_status).to eq(200)
    expect(second_status).to eq(409)
    expect(second_body["code"]).to eq("list_changed")
    expect(ContactDesk.where(branch: guam).order(:position, :id).pluck(:id)).to eq(seen.reverse)
  end
end
