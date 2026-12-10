# Quick restock's request key (slice R1a): RewardItem.change_stock! looks a key up in the restock
# audit entries while it holds the item's row lock, so a retry applies once. This partial unique
# index makes that lookup an index probe and makes the key unique per item in the database too.
# audit_logs is live and append-only, so the index is built CONCURRENTLY (outside a transaction).
class AddRestockRequestKeyIndexToAuditLogs < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  INDEX = "index_audit_logs_on_restock_request_key".freeze

  # A CONCURRENTLY build that fails (a duplicate key, a cancelled deploy) leaves the index behind
  # marked INVALID, and IF NOT EXISTS would then skip it on the retry and "succeed" with an index
  # that enforces nothing. So an invalid leftover is dropped first and built again.
  def up
    if invalid_index?
      execute "DROP INDEX CONCURRENTLY IF EXISTS public.#{INDEX}"
    end
    execute <<~SQL.squish
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS #{INDEX}
      ON public.audit_logs (target_id, ((metadata_json ->> 'request_key')))
      WHERE action = 'reward_item.restocked' AND target_type = 'RewardItem' AND metadata_json ? 'request_key'
    SQL
  end

  def invalid_index?
    select_value(<<~SQL.squish).present?
      SELECT 1 FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = #{quote(INDEX)} AND NOT i.indisvalid
    SQL
  end

  def down
    execute "DROP INDEX CONCURRENTLY IF EXISTS public.#{INDEX}"
  end
end
