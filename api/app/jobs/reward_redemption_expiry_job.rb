# Expires Rewards pickups nobody collected: 7 days after a pickup window ends (expires_at), each
# still-pending pickup gets its points back and its item goes back in stock (spec §3
# reward_redemptions). Runs in every PLATFORM_MODE, hourly (config/recurring.yml).
#
# Each pickup goes through RewardRedemptionRefund.expire!, the same locked path a cancel and the
# pickup desk (hand-over, no-show) take, so a pickup cancelled, collected or marked no-show at the
# same moment is refunded at most once, and a collected one never: the loser sees the new status
# and is skipped. Safe to run twice; a second run finds nothing due.
class RewardRedemptionExpiryJob < ApplicationJob
  queue_as :default

  BATCH_SIZE = 500

  # Slice R4: under the default "refund" rule (today's behavior) pickups expire as above. Under the
  # optional "hold" rule missed visits keep their points and nothing expires on its own: staff
  # rebook the visit or give the points back at the pickup desk.
  def perform(now: Time.current)
    rules = StoreVisitRules.current
    if rules.hold_missed?
      Rails.logger.info("[RewardRedemptionExpiryJob] missed visits are held; nothing expires")
      return { expired: 0, held: true }
    end

    expired = 0
    RewardRedemption.due_to_expire(at: now).order(:expires_at, :id).limit(BATCH_SIZE).each do |redemption|
      expired += 1 if RewardRedemptionRefund.expire!(redemption: redemption, now: now, rules: rules)
    rescue RewardRedemptionError => e
      Rails.logger.warn("[RewardRedemptionExpiryJob] skipped redemption=#{redemption.id} #{e.code}")
    end
    Rails.logger.info("[RewardRedemptionExpiryJob] expired=#{expired}")
    { expired: expired }
  end
end
