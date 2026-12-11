# Slice N3: a member's "Notify me" on a promotion that hasn't started or a sold-out shop item
# (legal-compliance LC-27). NotifyMeSender tells each member once, when the promotion starts or the
# item is back in stock: an in-app notice, plus an email when MarketingEligibility allows it.
#
#   active     waiting to be told (notified_at and cancelled_at both empty); one per member and target
#   notified   told; channels says how ({in_app} or {in_app,email})
#   cancelled  the member took it back, or it can't be sent (cancel_reason)
class NotifyInterest < ApplicationRecord
  TARGETS = { "promotion" => "Promotion", "reward_item" => "RewardItem" }.freeze
  CANCEL_REASONS = %w[member account_closed member_inactive target_gone target_closed].freeze
  CHANNELS = %w[in_app email sms].freeze
  # A member can wait on this many things at once.
  MAX_ACTIVE_PER_MEMBER = 50
  # How long a sent notice stays on /rewards/me for the app's one-time heads-up.
  NOTICE_WINDOW = 14.days

  belongs_to :consumer_account

  validates :target_type, inclusion: { in: TARGETS.keys }
  validates :cancel_reason, inclusion: { in: CANCEL_REASONS }, allow_nil: true

  scope :active, -> { where(notified_at: nil, cancelled_at: nil) }
  scope :notified, -> { where.not(notified_at: nil) }
  scope :for_target, ->(type, id) { where(target_type: type, target_id: id) }

  # For the admin lists, in one grouped query: per target id, how many members are still waiting,
  # how many were told and how many of those got the email too (running totals: each sell-out and
  # restock adds new rows). Targets nobody asked about get zeros.
  def self.counts_for(type, ids)
    empty = { waiting: 0, told: 0, emailed: 0 }.freeze
    rows = where(target_type: type, target_id: ids).group(:target_id).pluck(
      :target_id,
      Arel.sql("COUNT(*) FILTER (WHERE notified_at IS NULL AND cancelled_at IS NULL)"),
      Arel.sql("COUNT(*) FILTER (WHERE notified_at IS NOT NULL)"),
      Arel.sql("COUNT(*) FILTER (WHERE notified_at IS NOT NULL AND 'email' = ANY(channels))")
    )
    counts = rows.to_h { |id, waiting, told, emailed| [ id, { waiting: waiting, told: told, emailed: emailed } ] }
    Hash.new(empty).merge(counts)
  end

  def self.target_class(type)
    TARGETS.fetch(type).constantize
  end

  def target
    self.class.target_class(target_type).find_by(id: target_id)
  end

  def active?
    notified_at.nil? && cancelled_at.nil?
  end

  # NotificationDelivery.queue_for! files each email under a reference and an island.
  def public_reference = "notify-#{id}"
  def branch_id = nil
end
