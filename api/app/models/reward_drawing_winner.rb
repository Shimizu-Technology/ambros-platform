# A prize drawing winner (slice D1, A8 step 3). RewardDrawingDraw picks them, one row per place
# (position); see the create migration for the columns. Status:
#
#   won      the current winner for that place;
#   redrawn  staff drew someone else for this place (redraw_reason: did_not_claim or not_eligible);
#   void     the drawing was called off after the draw (RewardDrawingCallOff).
#
# The pick never changes once written: who, which entry, when, by whom, and the pool, total and
# random number that reproduce it (#replay_pick). Only the status columns move.
#
# The winner claims the prize by booking a pickup like merch (RewardRedemptionCreator.book_prize):
# a reward_redemptions row with reward_drawing_winner_id set and no points. The desk hands it over
# like any pickup. Claims are open until claim_by; after that staff may redraw.
class RewardDrawingWinner < ApplicationRecord
  STATUSES = %w[won redrawn void].freeze
  REDRAW_REASONS = {
    "did_not_claim" => "didn't claim the prize in time",
    "not_eligible" => "can't win (not eligible)"
  }.freeze
  CLAIM_DAYS = 14
  MAX_WINNERS = 20

  belongs_to :reward_item
  belongs_to :reward_redemption
  belongs_to :consumer_account
  belongs_to :drawn_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :redrawn_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :replaces_winner, class_name: "RewardDrawingWinner", optional: true
  has_many :prize_pickups, class_name: "RewardRedemption", inverse_of: :reward_drawing_winner,
                           dependent: :restrict_with_exception

  attr_readonly :reward_item_id, :reward_redemption_id, :consumer_account_id, :position, :drawn_at,
                :drawn_by_staff_user_id, :request_key, :pool, :pool_total, :random_value, :claim_by,
                :replaces_winner_id

  validates :status, inclusion: { in: STATUSES }
  validates :redraw_reason, inclusion: { in: REDRAW_REASONS.keys }, allow_nil: true

  scope :current, -> { where(status: "won") }

  before_destroy { raise ActiveRecord::ReadOnlyRecord, "reward_drawing_winners are kept" }

  def won?
    status == "won"
  end

  # The waiting or collected prize pickup, if any (at most one, by a unique index).
  def live_prize_pickup
    prize_pickups.detect { |p| %w[pending_pickup fulfilled].include?(p.status) }
  end

  def collected?
    live_prize_pickup&.status == "fulfilled"
  end

  def claim_open?(at = Time.current)
    won? && at < claim_by
  end

  # The entry the stored pool and random number land on: walking the pool in order and adding up
  # entries, the first entry whose running total passes random_value. Equal to reward_redemption_id
  # for every honest pick, so an audit can check it.
  def replay_pick
    running = 0
    pool.each do |entry_id, _account_id, entries|
      running += entries
      return entry_id if running > random_value
    end
    nil
  end

  # What NotificationDelivery shows on the Owner's problem list. Never the member.
  def public_reference
    "WIN-#{id}"
  end

  def branch_id
    nil
  end
end
