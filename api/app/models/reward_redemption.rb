require "securerandom"

# One Rewards shop redemption (spec §3 reward_redemptions): a merch pickup at a store, or raffle
# entries. Every state change runs through a service under the member's lock:
#   RewardRedemptionCreator  spends points, takes one from stock_qty (pickups);
#   RewardRedemptionRefund   cancel (member or staff), a staff no-show and the 7-day auto-expiry:
#                            one refund ledger entry and stock_qty + 1, only while
#                            status = 'pending_pickup'.
#   RewardPickupDesk         the store counter (p2.07): hand-over after a 21+ ID check, and no-show.
#   RewardPickList           the warehouse's "To send to stores" list and its "Sent to store" mark.
#   RewardDrawingCallOff     a called-off drawing: each entry 'cancelled' with its points refunded.
# A drawing winner's prize pickup (slice D1) is a pickup linked to the win (reward_drawing_winner)
# that cost nothing: points_spent 0, no ledger rows, and no stock taken or given back.
# A pickup is held until expires_at = the end of its pickup window + 7 days (CHECK in the DB).
# Never stores ID numbers or ID images.
class RewardRedemption < ApplicationRecord
  KINDS = %w[pickup raffle_entry].freeze
  STATUSES = %w[pending_pickup fulfilled cancelled expired entered no_show].freeze
  # Statuses whose points went back to the member.
  REFUNDED_STATUSES = %w[cancelled expired no_show].freeze
  # The pickup desk's idempotency key (and the member app's request_key) format.
  ACTION_KEY_FORMAT = /\A[A-Za-z0-9_-]{8,64}\z/
  HOLD_AFTER_WINDOW = 7.days
  GUAM_TIMEZONE = "Pacific/Guam".freeze
  # Stable ids for the original windows. Other ids snapshot the two Guam clock
  # times, so future store edits affect neither receipts nor the booked deadline.
  CLOCK_DIGITS = /(?:[01]\d|2[0-3])[0-5]\d/
  CUSTOM_WINDOW = /\A(#{CLOCK_DIGITS})-(#{CLOCK_DIGITS})\z/
  PICKUP_WINDOWS = {
    "am" => [ 10, 12, "10 AM – 12 PM" ],
    "mid" => [ 13, 15, "1 – 3 PM" ],
    "pm" => [ 16, 18, "4 – 6 PM" ]
  }.freeze
  CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789".chars.freeze
  MAX_RAFFLE_ENTRIES = 10

  belongs_to :consumer_account
  belongs_to :reward_item
  belongs_to :pickup_store, optional: true
  belongs_to :id_checked_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :cancelled_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :no_show_by_staff_user, class_name: "StaffUser", optional: true
  # The warehouse's "Sent to store" mark (slice R5, RewardPickList): internal only. Members never
  # see it, and it never changes the pickup's status.
  belongs_to :dispatched_by, class_name: "StaffUser", optional: true
  belongs_to :refunded_ledger_entry, class_name: "RewardLedgerEntry", optional: true
  belongs_to :reward_drawing_winner, optional: true, inverse_of: :prize_pickups
  has_many :reward_ledger_entries, dependent: :restrict_with_exception

  validates :confirmation_code, presence: true, uniqueness: true
  validates :kind, inclusion: { in: KINDS }
  validates :status, inclusion: { in: STATUSES }
  validates :points_spent, numericality: { only_integer: true, greater_than: 0 }, unless: :prize?
  validates :points_spent, numericality: { only_integer: true, equal_to: 0 }, if: :prize?
  validates :entries, numericality: { only_integer: true, in: 1..MAX_RAFFLE_ENTRIES }
  validate do
    errors.add(:pickup_window, :invalid) unless pickup_window.nil? || self.class.window_times(pickup_window)
  end

  scope :pending_pickup, -> { where(status: "pending_pickup") }
  scope :due_to_expire, ->(at: Time.current) { pending_pickup.where(expires_at: ..at) }
  scope :holding_stock_or_fulfilled, -> { where(status: %w[pending_pickup fulfilled]) }

  def self.generate_confirmation_code
    "CG-#{Array.new(6) { CODE_ALPHABET[SecureRandom.random_number(CODE_ALPHABET.size)] }.join}"
  end

  def self.window_id(from, to)
    PICKUP_WINDOWS.keys.find { |id| window_times(id) == [ from, to ] } || "#{from}-#{to}".delete(":")
  end

  def self.window_times(window)
    return unless window.is_a?(String)

    if (legacy = PICKUP_WINDOWS[window])
      return legacy.first(2).map { |hour| format("%02d:00", hour) }
    end

    match = CUSTOM_WINDOW.match(window)
    return unless match && match[1] < match[2]

    match.captures.map { |time| time.insert(2, ":") }
  end

  def self.window_ends_at(date, window)
    guam_clock(date, window_times(window)&.last)
  end

  # Slice R4: when a booked window starts (members can change or cancel a visit until then).
  def self.window_starts_at(date, window)
    guam_clock(date, window_times(window)&.first)
  end

  def self.guam_clock(date, clock)
    return unless date.is_a?(Date) && clock

    hour, minute = clock.split(":").map(&:to_i)
    ActiveSupport::TimeZone[GUAM_TIMEZONE].local(date.year, date.month, date.day, hour, minute)
  end
  private_class_method :guam_clock

  def self.window_label(window)
    times = window_times(window)
    return unless times

    from, to = times.map do |clock|
      hour, minute = clock.split(":").map(&:to_i)
      Time.utc(2000, 1, 1, hour, minute).strftime(minute.zero? ? "%-l %p" : "%-l:%M %p")
    end
    from = from.delete_suffix(to.last(3))
    "#{from} – #{to}"
  end

  def pickup?
    kind == "pickup"
  end

  # A drawing winner's prize pickup: no points in, none back.
  def prize?
    reward_drawing_winner_id.present?
  end

  def pending_pickup?
    status == "pending_pickup"
  end

  def window_label
    self.class.window_label(pickup_window)
  end

  # The pickup's own window end, as booked. Read from the row (never recomputed from
  # PICKUP_WINDOWS), so per-store pickup hours can change the windows without touching this.
  def window_over?(at = Time.current)
    pickup_window_ends_at.present? && pickup_window_ends_at <= at
  end

  def window_starts_at
    self.class.window_starts_at(pickup_date, pickup_window)
  end

  # Slice R4: the member may reschedule or cancel a waiting visit only before its window starts.
  def window_started?(at = Time.current)
    starts = window_starts_at
    starts.present? && starts <= at
  end

  def member_changeable?(at = Time.current)
    pickup? && pending_pickup? && !window_started?(at)
  end

  # Staff marked the visit as missed and the points are held (StoreVisitRules "hold").
  def visit_missed?
    visit_missed_at.present?
  end

  # "CGR-•••••3XQ": enough for staff to tell members apart, never the phone or email.
  def masked_member_reference
    ConsumerAccount.mask_reference(consumer_account&.public_reference)
  end
end
