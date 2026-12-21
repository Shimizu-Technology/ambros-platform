# Atomic single claim of a Rewards QR code (POST /api/v1/rewards/claims).
#
# Lock order, inside one transaction:
#   1. ConsumerAuthLock for the claiming member (advisory lock on the phone HMAC, then the
#      consumer_accounts row). This is the same lock closure, sign-out and refresh take, so a claim
#      never lands on an account that is mid-closure, and one member's retries run one at a time.
#   2. The reward_qr_codes or legacy_reward_codes row, SELECT ... FOR UPDATE. Two members claiming one code queue here;
#      the second sees claimed_at or the existing ledger entry for its use policy.
#   3. Legacy only: a shared batch lock, so voiding waits for claims and vice versa.
# Every check uses the time read after the last lock is held, so a claim that waited on the code past its expiry is refused with 410.
#
# Legacy claims use the same lock order. The unique ledger key scopes the claim to the
# code or (code, account). A duplicate in that scope always returns 409.
#
# Native outcomes: a first claim writes one ledger entry (+points_value); the same member claiming again
# gets the same answer back with replayed: true and nothing written; a different member gets 409;
# an unknown code 404; a void or expired code 410. The unique idempotency_key and the partial
# unique index on reward_ledger_entries.reward_qr_code_id back this up in the database.
class RewardQrClaim
  Result = Data.define(:replayed, :points_earned, :balance, :claimed_at, :reward_qr_code_id, :brand_name, :brand_slug) do
    def as_json(*)
      {
        status: "claimed",
        replayed: replayed,
        points_earned: points_earned,
        balance: balance,
        claimed_at: claimed_at.utc.iso8601,
        brand: { name: brand_name, slug: brand_slug }
      }
    end
  end

  # ActiveSupport::Notifications events, fired in the claiming thread. The race specs use them to
  # prove two claims really overlapped.
  BEFORE_LOCK_EVENT = "before_lock.reward_qr_claim".freeze
  LOCKED_EVENT = "locked.reward_qr_claim".freeze

  def self.call(account:, raw_code:, now: nil, legacy: false)
    if legacy
      digests = LegacyRewardCode.lookup_digests(raw_code)
      raise RewardClaimError.new(:qr_code_not_found) if digests.empty?

      # Missing and not-yet-active codes both exit after one non-locking query.
      code = LegacyRewardCode.joins(:legacy_reward_batch)
                             .where(legacy_reward_batches: { valid_from: ..(now || Time.current) })
                             .find_by(code_hmac_hash: digests)
      raise RewardClaimError.new(:legacy_unavailable) unless code
    else
      code = RewardQrCode.find_by_token(raw_code)
      raise RewardClaimError.new(:qr_code_not_found) unless code
    end

    ActiveSupport::Notifications.instrument(BEFORE_LOCK_EVENT, reward_qr_code_id: code.id)
    ConsumerAuthLock.for_account(account, now: now) do |locked_account, _account_locked_at|
      raise ConsumerAuthError.new(:invalid_consumer_token) if locked_account.nil? || !locked_account.active?

      # nil if the row was deleted between the lookup and the lock: same answer as an unknown code.
      locked_code = code.class.lock.find_by(id: code.id)
      raise RewardClaimError.new(:qr_code_not_found) if locked_code.nil?

      ActiveSupport::Notifications.instrument(LOCKED_EVENT, reward_qr_code_id: code.id)
      next claim_legacy(locked_account, locked_code, now) if legacy

      at = now || Time.current

      batch = locked_code.reward_qr_batch

      if locked_code.claimed?
        raise RewardClaimError.new(:already_claimed) unless locked_code.claimed_by_consumer_id == locked_account.id

        entry = RewardLedgerEntry.find_by!(reward_qr_code_id: locked_code.id)
        next build_result(entry, batch, locked_account, replayed: true)
      end

      raise RewardClaimError.new(:qr_code_void) if locked_code.voided? || batch.voided?
      raise RewardClaimError.new(:qr_code_expired) if batch.expired?(now: at)

      locked_code.update!(claimed_by_consumer: locked_account, claimed_at: at)
      entry = RewardLedgerEntry.create!(
        consumer_account: locked_account,
        entry_kind: "qr_claim",
        delta_points: batch.points_value,
        idempotency_key: RewardLedgerEntry.qr_claim_key(locked_code.id),
        reward_qr_code: locked_code,
        reason: "QR card #{batch.public_reference} ##{locked_code.serial}",
        created_at: at
      )
      build_result(entry, batch, locked_account, replayed: false)
    end
  end

  def self.claim_legacy(account, code, now)
    batch = LegacyRewardBatch.lock("FOR SHARE").find(code.legacy_reward_batch_id)
    at = now || Time.current
    raise RewardClaimError.new(:qr_code_void) if batch.voided_at

    key = "legacy_code_claim:#{code.id}"
    key += ":#{account.id}" if batch.use_policy == "per_member_once"
    raise RewardClaimError.new(:already_claimed) if RewardLedgerEntry.exists?(idempotency_key: key)
    raise RewardClaimError.new(:legacy_unavailable) if at < batch.valid_from
    raise RewardClaimError.new(:qr_code_expired) if at >= batch.valid_until

    entry = RewardLedgerEntry.create!(
      consumer_account: account, entry_kind: "legacy_code_claim", delta_points: batch.points,
      idempotency_key: key, reason: "Printed Rewards batch #{batch.reference}", created_at: at
    )
    { status: "claimed", replayed: false, points_earned: entry.delta_points,
      balance: RewardLedgerEntry.balance_for(account.id), claimed_at: at.utc.iso8601 }
  rescue ActiveRecord::RecordNotUnique
    raise RewardClaimError.new(:already_claimed)
  end
  private_class_method :claim_legacy

  def self.build_result(entry, batch, account, replayed:)
    brand = batch.brand
    Result.new(
      replayed: replayed,
      points_earned: entry.delta_points,
      balance: RewardLedgerEntry.balance_for(account.id),
      claimed_at: entry.created_at,
      reward_qr_code_id: entry.reward_qr_code_id,
      brand_name: brand.name,
      brand_slug: brand.slug
    )
  end
  private_class_method :build_result
end
