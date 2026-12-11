# Slice R5: an index for the dispatched_by_id foreign key, so deleting a staff account (ON DELETE
# SET NULL) never scans the whole reward_redemptions table. Only marked rows are indexed.
#
# reward_redemptions is live, so the index is built CONCURRENTLY, outside a transaction. A
# CONCURRENTLY build that fails (a cancelled deploy, a lock timeout) leaves the index behind marked
# INVALID, and IF NOT EXISTS would then skip it on the retry and "succeed" with an index that is
# never used. So an invalid leftover is dropped first and built again.
class AddRewardRedemptionsDispatchedByIndex < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  INDEX = "index_reward_redemptions_on_dispatched_by_id".freeze

  def up
    execute "DROP INDEX CONCURRENTLY IF EXISTS public.#{INDEX}" if invalid_index?
    execute <<~SQL.squish
      CREATE INDEX CONCURRENTLY IF NOT EXISTS #{INDEX}
      ON public.reward_redemptions (dispatched_by_id)
      WHERE dispatched_by_id IS NOT NULL
    SQL
  end

  def down
    execute "DROP INDEX CONCURRENTLY IF EXISTS public.#{INDEX}"
  end

  def invalid_index?
    select_value(<<~SQL.squish).present?
      SELECT 1 FROM pg_index i
      JOIN pg_class c ON c.oid = i.indexrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = #{quote(INDEX)} AND NOT i.indisvalid
    SQL
  end
end
