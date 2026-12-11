# Specs that commit rows (self.use_transactional_tests = false) must leave the database as they
# found it: a leftover row breaks other specs depending on run order, and on a structure-only
# database it can break a whole file. Two checks, each one query per snapshot:
#   - every example under spec/concurrency fails if, after its own hooks ran, a row it committed is
#     still there or a row that was there before it is gone; and
#   - the run fails if it leaves committed rows anywhere (an after(:suite) check over the same
#     tables), which also covers committed rows from specs outside spec/concurrency.
# Rows are compared by id, so a seeded database's own rows don't count.
module CommittedRowsGuard
  # Rows kept on purpose: audit_logs is append-only (specs can't delete what they write), and
  # site_settings and staff_security_settings are singletons the app creates on first read. The
  # built-in staff roles are seeded before the suite snapshot (see before(:suite) below), so
  # staff_roles and staff_role_permissions stay guarded.
  EXEMPT_TABLES = %w[
    schema_migrations ar_internal_metadata audit_logs site_settings staff_security_settings
  ].freeze

  class << self
    attr_accessor :suite_snapshot
  end

  module_function

  # { table => [ids] } for every table that has rows.
  def snapshot
    connection = ActiveRecord::Base.connection
    tables = connection.tables - EXEMPT_TABLES
    sql = tables.map do |table|
      "SELECT #{connection.quote(table)} AS t, array_agg(id ORDER BY id)::text AS ids FROM #{connection.quote_table_name(table)} HAVING count(*) > 0"
    end.join(" UNION ALL ")
    connection.select_rows(sql).to_h { |table, ids| [ table, ids.delete("{}").split(",").map(&:to_i) ] }
  end

  def differences(before, after)
    (before.keys | after.keys).sort.filter_map do |table|
      left = after.fetch(table, []) - before.fetch(table, [])
      gone = before.fetch(table, []) - after.fetch(table, [])
      next if left.empty? && gone.empty?

      parts = []
      parts << "left behind ids #{left.first(10).join(', ')}#{' ...' if left.size > 10}" if left.any?
      parts << "removed ids #{gone.first(10).join(', ')}#{' ...' if gone.size > 10}" if gone.any?
      "#{table}: #{parts.join('; ')}"
    end
  end

  def verify!(before, label)
    problems = differences(before, snapshot)
    return if problems.empty?

    raise "#{label} changed committed rows (clean up what it creates, restore what it removes):\n  " +
          problems.join("\n  ")
  end
end

RSpec.configure do |config|
  config.define_derived_metadata(file_path: %r{/spec/concurrency/}) { |meta| meta[:committed_rows_guard] = true }

  # An around hook: it wraps the example's own around hooks too, which can create rows (or set
  # some aside and put them back) outside the before and after hooks.
  config.around(:each, :committed_rows_guard) do |example|
    before = CommittedRowsGuard.snapshot
    example.run
    CommittedRowsGuard.verify!(before, "This example")
  end

  # Seed the built-in roles and shop categories first (idempotent; legacy_staff_roles.rb does it too) so the snapshot
  # doesn't depend on which support file's before(:suite) hook runs first.
  config.before(:suite) do
    StaffRoleDefaults.ensure_seeded!
    # The starting Rewards shop categories (slice C1-Shop): structure.sql carries no rows.
    RewardCategory.ensure_defaults!
    CommittedRowsGuard.suite_snapshot = CommittedRowsGuard.snapshot
  end
  config.after(:suite) { CommittedRowsGuard.verify!(CommittedRowsGuard.suite_snapshot, "This run") }
end
