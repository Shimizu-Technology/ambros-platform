class PrivateBucketChecks
  def initialize(client, bucket)
    @client = client
    @bucket = bucket
  end

  def call
    rules = @client.get_bucket_lifecycle_configuration(bucket: @bucket).rules.select { |rule| rule.status == "Enabled" }
    block = @client.get_public_access_block(bucket: @bucket).public_access_block_configuration
    encryption = @client.get_bucket_encryption(bucket: @bucket).server_side_encryption_configuration
    versioning = @client.get_bucket_versioning(bucket: @bucket).status

    {
      "Block Public Access" => block.block_public_acls && block.ignore_public_acls &&
        block.block_public_policy && block.restrict_public_buckets,
      "Default encryption" => encryption.rules.any? { |rule| rule.apply_server_side_encryption_by_default&.sse_algorithm.present? },
      "Version retention" => versioning.nil? || rules.any? { |rule| expires_old_versions?(rule) },
      "Incoming expiry" => rules.any? { |rule| prefix_only?(rule, "incoming/") && rule.expiration&.days == 1 }
    }
  end

  private

  # Suspended buckets can still have old versions. Don't accept rules that spare some objects.
  def expires_old_versions?(rule)
    expiry = rule.noncurrent_version_expiration
    prefix_only?(rule, "") && expiry&.noncurrent_days == 1 && expiry.newer_noncurrent_versions.nil?
  end

  def prefix_only?(rule, prefix)
    filter = rule.filter.to_h
    filter.except(:prefix).empty? && (filter[:prefix] || rule.prefix).to_s == prefix
  end
end
