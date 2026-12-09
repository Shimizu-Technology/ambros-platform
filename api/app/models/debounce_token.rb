# Latest trigger token for a debounced action, one row per key (see NetlifyRebuildHookService).
class DebounceToken < ApplicationRecord
  def self.write!(key, token)
    upsert({ key: key, token: token }, unique_by: :key)
  end

  def self.read(key)
    where(key: key).pick(:token)
  end

  # Deletes the row only if it still holds this token, so a newer token written meanwhile survives.
  def self.clear_if_matches!(key, token)
    where(key: key, token: token).delete_all
  end
end
