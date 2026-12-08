class CareersDocumentPurger
  RESUMES_KEY_PREFIX = "resumes/".freeze

  def self.purge(storage_keys)
    keys = Array(storage_keys).filter_map do |raw_key|
      key = raw_key.to_s.strip
      next if key.empty?
      next unless key.start_with?(RESUMES_KEY_PREFIX)

      key
    end.uniq

    deleted_count = 0
    failed_keys = []

    keys.each do |key|
      PrivateDocumentStorage.delete_object(key: key)
      deleted_count += 1
    rescue StandardError => e
      failed_keys << key
      Rails.logger.error("[CareersDocumentPurger] Failed to delete #{key}: #{e.class}")
    end

    {
      deleted_count: deleted_count,
      failed_keys: failed_keys
    }
  end
end
