# Slice R5: the admin Pickups list reads reward_redemptions newest first and pages by
# (created_at, id) (RewardRedemptionSearch). This index serves that order and the cursor, so a later
# page is an index range scan instead of a sort of the whole table.
#
# reward_redemptions is live, so the index is built CONCURRENTLY, outside a transaction. A
# CONCURRENTLY build that fails leaves the index behind marked INVALID, and IF NOT EXISTS would then
# skip it on the retry; so an invalid leftover is dropped first and built again.
class AddRewardRedemptionsCreatedAtIdIndex < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  INDEX = "index_reward_redemptions_on_created_at_id_desc".freeze

  def up
    execute "DROP INDEX CONCURRENTLY IF EXISTS public.#{INDEX}" if invalid_index?
    execute <<~SQL.squish
      CREATE INDEX CONCURRENTLY IF NOT EXISTS #{INDEX}
      ON public.reward_redemptions (created_at DESC, id DESC)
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
