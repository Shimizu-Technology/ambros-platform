require "rails_helper"
require Rails.root.join("db/migrate/20261211050000_add_audit_logs_actor_action_index")

# The desk's audit index is built CONCURRENTLY (audit_logs takes a write on almost every request),
# which PostgreSQL refuses inside a transaction, so this example runs outside the usual one. It
# only drops and rebuilds this one index and leaves it in place.
RSpec.describe AddAuditLogsActorActionIndex do
  self.use_transactional_tests = false

  def index_name = described_class::INDEX

  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  def connection
    ActiveRecord::Base.connection
  end

  def index_definition
    connection.select_value("SELECT indexdef FROM pg_indexes WHERE indexname = '#{index_name}'")
  end

  after { migrate(:up) unless index_definition }

  it "runs outside a transaction and builds the index concurrently, safely twice either way" do
    expect(described_class.disable_ddl_transaction).to be(true)

    statements = []
    subscriber = ActiveSupport::Notifications.subscribe("sql.active_record") { |*, payload| statements << payload[:sql] }
    begin
      migrate(:down)
      expect(index_definition).to be_nil
      migrate(:down)
      migrate(:up)
      migrate(:up)
    ensure
      ActiveSupport::Notifications.unsubscribe(subscriber)
    end

    expect(statements.grep(/CREATE INDEX CONCURRENTLY IF NOT EXISTS "#{index_name}"/)).not_to be_empty
    # Rails checks if_exists itself, then drops concurrently (a second down is a no-op, above).
    expect(statements.grep(/DROP INDEX CONCURRENTLY "#{index_name}"/).size).to eq(1)
    expect(index_definition).to include("(actor_staff_user_id, action, created_at)")
    expect(connection.select_value("SELECT indisvalid FROM pg_index WHERE indexrelid = '#{index_name}'::regclass")).to be(true)
  end
end
