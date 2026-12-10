# Quick restock's request key (slice R1a): RewardItem.change_stock! looks a key up in the restock
# audit entries while it holds the item's row lock, so a retry applies once. This partial unique
# index makes that lookup an index probe and makes the key unique per item in the database too.
# audit_logs is live and append-only, so the index is built CONCURRENTLY (outside a transaction).
class AddRestockRequestKeyIndexToAuditLogs < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  INDEX = "index_audit_logs_on_restock_request_key".freeze

  def up
    execute <<~SQL.squish
      CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS #{INDEX}
      ON public.audit_logs (target_id, ((metadata_json ->> 'request_key')))
      WHERE action = 'reward_item.restocked' AND target_type = 'RewardItem' AND metadata_json ? 'request_key'
    SQL
  end

  def down
    execute "DROP INDEX CONCURRENTLY IF EXISTS public.#{INDEX}"
  end
end
