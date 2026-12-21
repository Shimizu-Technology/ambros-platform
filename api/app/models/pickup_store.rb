# One of the Guam stores where members collect Rewards shop items (spec §3 pickup_stores). Staff
# role assignments can be scoped to a store (pickup.fulfill, p2.07).
#
# The slug is the store's id in the member app. Staff never type it (slice R5): a new store gets one
# made from its name ("Tamuning Store" -> "tamuning-store", "-2" and up if taken), and it never
# changes on a rename, so a member's pickup keeps pointing at the same store.
class PickupStore < ApplicationRecord
  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  SLUG_MAX = 60
  CLOCK = /\A(?:[01]\d|2[0-3]):[0-5]\d\z/
  MAX_SLOTS = 12
  WEEKDAYS = (0..6).to_a.freeze
  WEEKDAY_STRING = /\A[0-6]\z/
  # Slice R4: closed dates (holidays) and the visits each window takes (NULL: no limit).
  MAX_CLOSED_DATES = 400
  MAX_WINDOW_CAPACITY = 1000

  has_many :staff_role_assignments, dependent: :restrict_with_exception
  has_many :reward_redemptions, dependent: :restrict_with_error

  before_validation :normalize_fields
  before_validation :use_legacy_hours, on: :create

  # Staff never type the slug: when the name is blank, only the name's own error shows.
  validates :slug, presence: true, uniqueness: { message: "is already used by another store" },
                   format: { with: SLUG_FORMAT }, unless: -> { name.blank? && new_record? }
  validates :name, presence: true, length: { maximum: 120 }
  validates :village, presence: true, length: { maximum: 80 }
  validates :address, length: { maximum: 200 }, allow_nil: true
  validates :hours_text, length: { maximum: 120 }, allow_nil: true
  validates :sort_order, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validates :visit_window_capacity, numericality: { only_integer: true, in: 1..MAX_WINDOW_CAPACITY }, allow_nil: true
  validate :validate_pickup_weekdays
  validate :validate_pickup_slots
  validate :validate_closed_dates

  scope :active, -> { where(active: true) }
  # Stores members can see and book: active, and never a synthetic sample store in production.
  scope :bookable, lambda { |mode: PlatformMode.current|
    rel = active
    rel = rel.where(is_sample: false) if mode.to_s == "production"
    rel
  }
  scope :ordered, -> { order(:sort_order, :name, :id) }

  # A free slug made from a name: "Tamuning Store" -> "tamuning-store", then "-2", "-3"... if taken.
  # A name with no letters or digits to use (only symbols or another script) gets "store-1",
  # "store-2"... so staff never see an error about a field they don't type. Nil for a blank name:
  # the name's own "can't be blank" says what to fix.
  def self.slug_from_name(name, except_id: nil)
    return nil if name.to_s.strip.empty?

    base = I18n.transliterate(name.to_s).downcase.gsub(/[^a-z0-9]+/, "-").gsub(/\A-+|-+\z/, "")[0, SLUG_MAX]
    base = base.to_s.sub(/-+\z/, "")
    if base.empty? || !base.match?(/[a-z0-9]/)
      taken = where("slug LIKE 'store-%'").pluck(:slug).to_set
      return (1..).lazy.map { |n| "store-#{n}" }.find { |candidate| !taken.include?(candidate) }
    end

    taken = where("slug = :base OR slug LIKE :like", base: base, like: "#{sanitize_sql_like(base)}-%")
    taken = taken.where.not(id: except_id) if except_id
    taken = taken.pluck(:slug).to_set
    return base unless taken.include?(base)

    (2..).each do |n|
      candidate = "#{base}-#{n}"
      return candidate unless taken.include?(candidate)
    end
  end

  # Staff call the slug the store's web address (it's the store's id in the member app).
  def self.human_attribute_name(attribute, options = {})
    attribute.to_s == "slug" ? "Web address" : super
  end

  def pickup_on?(date)
    pickup_weekdays.include?(date.wday)
  end

  # Slice R4: a holiday or other day this store takes no visits (Guam date).
  def closed_on?(date)
    Array(closed_dates).include?(date)
  end

  # The visit windows members pick from: the pickup hours cut into windows of the current length
  # (StoreVisitSchedule.windows_for). Pass window_minutes to skip reading the rules again.
  def pickup_windows(window_minutes: StoreVisitRules.current.window_minutes)
    StoreVisitSchedule.windows_for(self, window_minutes).map { |slot| { id: slot.id, label: slot.label } }
  end

  private

  # Older store definitions supplied only a notice. Recognize just the exact
  # historical labels on creation. Staff-edited slots always take precedence.
  def use_legacy_hours
    return if pickup_slots_came_from_user?

    legacy = (RewardRedemption::PICKUP_WINDOWS.keys + [ "1400-1600" ]).find do |id|
      hours_text == "Pickups #{RewardRedemption.window_label(id)}"
    end
    return unless legacy

    from, to = RewardRedemption.window_times(legacy)
    self.pickup_slots = [ { "start" => from, "end" => to } ]
  end

  def validate_pickup_slots
    unless pickup_slots.is_a?(Array) && pickup_slots.size.between?(1, MAX_SLOTS)
      errors.add(:pickup_slots, "must include 1 to #{MAX_SLOTS} time windows")
      return
    end
    valid = pickup_slots.all? do |slot|
      slot.is_a?(Hash) && slot.keys.sort == %w[end start] &&
        slot.values.all? { |value| value.is_a?(String) && CLOCK.match?(value) } && slot["start"] < slot["end"]
    end
    unless valid
      errors.add(:pickup_slots, "need a start and a later end on the same day (HH:MM)")
      return
    end

    self.pickup_slots = pickup_slots.sort_by { |slot| slot["start"] }
    if pickup_slots.each_cons(2).any? { |a, b| a["end"] > b["start"] }
      errors.add(:pickup_slots, "cannot overlap")
    end
  end

  # Each entry a real date (YYYY-MM-DD), checked on the raw input: the date-array cast turns
  # "garbage" into nil. Stored once each, in order.
  def validate_closed_dates
    if @invalid_closed_dates
      errors.add(:closed_dates, "must be dates like 2026-12-25")
    elsif Array(closed_dates).size > MAX_CLOSED_DATES
      errors.add(:closed_dates, "can list up to #{MAX_CLOSED_DATES} dates")
    end
  end

  def normalize_closed_dates
    @invalid_closed_dates = false
    raw = closed_dates_before_type_cast
    return unless raw.is_a?(Array)

    dates = raw.map do |value|
      next value if value.is_a?(Date)

      StoreVisitSchedule.parse_date(value) if value.is_a?(String) && value.strip.match?(/\A\d{4}-\d{2}-\d{2}\z/)
    end
    @invalid_closed_dates = dates.any?(&:nil?)
    self.closed_dates = dates.uniq.sort unless @invalid_closed_dates
  end

  def normalize_fields
    normalize_closed_dates
    self.name = name.to_s.strip.presence
    self.slug = slug.to_s.strip.downcase.presence
    self.slug ||= self.class.slug_from_name(name, except_id: id) if new_record?
    self.address = address.to_s.strip.presence
    self.hours_text = hours_text.to_s.strip.presence
    # Read the raw input: the integer-array cast already turned "garbage" into 0 and "1.5" into 1.
    @invalid_weekdays = false
    raw = pickup_weekdays_before_type_cast
    return unless raw.is_a?(Array) # a value read from the database ("{1,2}"), already valid

    @invalid_weekdays = !raw.all? do |day|
      (day.is_a?(Integer) && WEEKDAYS.include?(day)) || (day.is_a?(String) && WEEKDAY_STRING.match?(day.strip))
    end
    self.pickup_weekdays = raw.map { |day| Integer(day.to_s.strip, 10) }.uniq.sort unless @invalid_weekdays
  end

  # Checked on the raw input: the integer-array cast turns "garbage" into 0 and "1.5" into 1,
  # which would silently save a different schedule.
  def validate_pickup_weekdays
    if @invalid_weekdays
      errors.add(:pickup_weekdays, "must be weekdays 0 (Sunday) to 6 (Saturday)")
      return
    end

    days = Array(pickup_weekdays)
    if days.empty?
      errors.add(:pickup_weekdays, "needs at least one pickup day")
    elsif !days.all? { |day| WEEKDAYS.include?(day) }
      errors.add(:pickup_weekdays, "must be weekdays 0 (Sunday) to 6 (Saturday)")
    end
  end
end
