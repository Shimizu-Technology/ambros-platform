require "rails_helper"

# Real races on the one member-lookup budget (AdminMemberLookupThrottle): separate threads and
# database connections, committed rows, all released together. One staff member with 29 lookups
# used fires five more at once; the per-staff advisory lock
# makes them queue, so exactly one gets the 30th slot and the rest are refused. Every row uses
# member.lookup and this staff member: audit_logs is append-only, so committed rows stay, and no
# other spec counts that action across all staff.
RSpec.describe "Admin member lookup budget concurrency" do
  self.use_transactional_tests = false

  let(:tag) { SecureRandom.hex(5) }
  let!(:staff) do
    StaffUser.create!(email: "lookup-race-#{tag}@example.test", full_name: "Synthetic Racer #{tag}",
                      clerk_user_id: "user_race_#{tag}")
  end

  after { StaffUser.where(id: staff.id).delete_all }

  def race(count)
    ready = Queue.new
    gate = Queue.new
    threads = Array.new(count) do
      Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do |connection|
          connection.select_value("SELECT 1")
          ready << true
          next :aborted if gate.pop == :abort

          action = "member.lookup"
          AdminMemberLookupThrottle.lookup!(staff_user: staff, action: action, target_type: "ConsumerAccount") do
            # Hold the lock a moment, so a racer that skipped it would get past the count too.
            sleep 0.05
            [ :looked_up, "none", { method: "phone", found: false } ]
          end
        rescue AdminMemberLookupThrottle::Limited
          :limited
        rescue StandardError => e
          e
        end
      end
    end
    opened = false
    begin
      count.times { ready.pop(timeout: 30) || raise("racer never became ready") }
      count.times { gate << :go }
      opened = true
      threads.map do |thread|
        raise "racer did not finish within 30s (possible deadlock)" if thread.join(30).nil?

        thread.value
      end
    ensure
      count.times { gate << :abort } unless opened
      threads.each { |thread| thread.join(5) || (thread.kill && thread.join(5)) }
    end
  end

  it "lets at most one of five parallel lookups through at 29 used" do
    29.times do
      AuditLog.record!(actor: staff, action: "member.lookup", target_type: "ConsumerAccount",
                       target_id: "none", metadata: { method: "phone", found: false })
    end
    expect(AdminMemberLookupThrottle.used(staff)).to eq(29)

    results = race(5)
    expect(results.grep(Exception)).to eq([])
    expect(results.count(:looked_up)).to eq(1)
    expect(results.count(:limited)).to eq(4)
    expect(AdminMemberLookupThrottle.used(staff)).to eq(30)
  end
end
