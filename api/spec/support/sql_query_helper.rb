# Captures the SQL a block runs, for specs that assert on query counts or query text.
#
# Only queries from the calling thread count, and Active Record's own SCHEMA lookups are
# skipped. Those lookups run again whenever another spec (a migration spec, for example) has
# reset the column information, so counting them makes a spec pass or fail by random seed.
module SqlQueryHelper
  # capture_queries { get "/path" }                        => every SQL string the block ran
  # capture_queries(matching: /FROM "brands"/) { ... }     => only the ones matching
  # matching: takes a Regexp or a String (substring match).
  def capture_queries(matching: nil)
    queries = []
    thread = Thread.current
    callback = lambda do |*, payload|
      next unless Thread.current == thread
      next if payload[:name] == "SCHEMA"

      sql = payload[:sql]
      queries << sql if matching.nil? || sql_matches?(sql, matching)
    end
    ActiveSupport::Notifications.subscribed(callback, "sql.active_record") { yield }
    queries
  end

  # count_queries(matching: "staff_security_settings") { get "/path" } => 2
  def count_queries(matching: nil, &block)
    capture_queries(matching: matching, &block).size
  end

  private

  def sql_matches?(sql, matching)
    matching.is_a?(Regexp) ? matching.match?(sql) : sql.include?(matching)
  end
end

RSpec.configure do |config|
  config.include SqlQueryHelper
end
