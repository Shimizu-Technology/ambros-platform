# Latest trigger token for a debounced action, one row per key (see NetlifyRebuildHookService).
class DebounceToken < ApplicationRecord
  def self.write!(key, token)
    upsert({ key: key, token: token }, unique_by: :key)
  end

  def self.read(key)
    where(key: key).pick(:token)
  end
end
