require "csv"

# CSV from an authenticated Owner. Validate the entire file before writing. Never echo a
# field, parser error or source line to the caller or store the submitted file.
class LegacyRewardImport
  class Invalid < StandardError; end
  HEADERS = %w[code batch_id points valid_from valid_until use_policy].freeze
  MAX_BYTES = 2.megabytes

  def self.call(csv:, actor:, dry_run:, request_id:)
    new.call(csv: csv, actor: actor, dry_run: dry_run, request_id: request_id)
  end

  def call(csv:, actor:, dry_run:, request_id:)
    raise Invalid unless csv.is_a?(String) && csv.bytesize <= MAX_BYTES && csv.valid_encoding?

    @terms = {}
    @codes = {}
    rows = CSV.parse(csv.delete_prefix("\uFEFF"), headers: true)
    raise Invalid unless rows.headers == HEADERS && rows.any?

    rows.each { |row| parse(row.fields) }
    LegacyRewardBatch.transaction do
      batches = LegacyRewardBatch.where(reference: @terms.keys).index_by(&:reference)
      batches.each do |ref, batch|
        raise Invalid unless @terms.fetch(ref).all? { |key, value| batch[key] == value }
      end
      existing = LegacyRewardCode.where(code_hmac_hash: @codes.keys).pluck(:code_hmac_hash, :legacy_reward_batch_id)
      existing.each do |digest, id|
        raise Invalid unless batches[@codes.delete(digest)]&.id == id
      end

      save(batches) unless dry_run
      summary = { dry_run: dry_run, new_codes: @codes.size, unchanged: existing.size, batches: @terms.size }
      AuditLog.record!(actor: actor, action: "legacy_rewards.import", target_type: "LegacyRewardBatch",
                       target_id: request_id, metadata: summary, request_id: request_id)
      summary
    end
  rescue CSV::MalformedCSVError, ArgumentError, ActiveRecord::RecordNotUnique
    raise Invalid
  end

  private

  def parse(fields)
    raw, ref, points, starts, ends, policy = fields
    digest = LegacyRewardCode.digest(raw)
    raise Invalid unless fields.size == HEADERS.size && digest && ref&.match?(/\A[A-Za-z0-9_-]{1,64}\z/)
    raise Invalid unless points&.match?(/\A[1-9]\d{0,3}\z/) && RewardQrBatch::POINTS_RANGE.cover?(points.to_i)
    raise Invalid unless %w[single_use per_member_once].include?(policy)

    terms = { points: points.to_i, valid_from: timestamp(starts), valid_until: timestamp(ends), use_policy: policy }
    raise Invalid unless terms[:valid_from] < terms[:valid_until]
    raise Invalid unless (@terms[ref] ||= terms) == terms && (@codes[digest] ||= ref) == ref
  end

  def timestamp(value)
    raise Invalid unless value&.match?(/\A\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)\z/)

    DateTime.rfc3339(value).to_time.utc
  end

  def save(batches)
    @terms.each do |ref, terms|
      batches[ref] ||= LegacyRewardBatch.create!(terms.merge(reference: ref))
    end
    @codes.each_slice(1000) do |slice|
      LegacyRewardCode.insert_all!(slice.map do |digest, ref|
        { code_hmac_hash: digest, legacy_reward_batch_id: batches.fetch(ref).id }
      end)
    end
  end
end
