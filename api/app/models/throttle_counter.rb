# Rack::Attack includes the time bucket in each key. One Postgres statement counts
# simultaneous first hits too, when there is no existing row to lock.
class ThrottleCounter < ApplicationRecord
  def self.increment(key, amount, expires_in:)
    result = upsert(
      { id: Digest::SHA256.hexdigest(key), hits: amount, expires_at: expires_in.seconds.from_now },
      on_duplicate: Arel.sql("hits = throttle_counters.hits + EXCLUDED.hits"),
      returning: %w[hits]
    )
    result.rows.first.first
  end

  def self.prune_expired
    where(expires_at: ..Time.current).in_batches.delete_all
  end
end
