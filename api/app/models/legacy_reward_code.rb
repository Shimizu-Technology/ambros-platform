class LegacyRewardCode < ApplicationRecord
  belongs_to :legacy_reward_batch

  FORMATS = JSON.parse(Rails.root.join("config/legacy_reward_patterns.json").read).map do |pattern|
    /\A(?:#{pattern.fetch("code")})\z/
  end.freeze

  # Exact bytes, domain-separated from native tokens. Never use native case folding.
  def self.digest(raw)
    return unless raw.is_a?(String) && raw.bytesize <= 128 && raw.ascii_only?
    return unless FORMATS.any? { |format| format.match?(raw) }

    RewardQrToken.digest("legacy:v1:#{raw}")
  end

  # The ledger's unique idempotency_key index enforces both policies, including after
  # preview cleanup or a retry. Use the digest so a re-import cannot reset a claim.
  def claim_key(account)
    key = "legacy_code_claim:#{code_hmac_hash}"
    legacy_reward_batch.use_policy == "single_use" ? key : "#{key}:#{account.id}"
  end
end
