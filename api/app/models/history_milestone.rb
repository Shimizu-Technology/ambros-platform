class HistoryMilestone < ApplicationRecord
  include MediaSlotAttachment
  include TriggersNetlifyRebuild
  include OpenPagePhotoSlot

  MAX_FACTS = 3
  MAX_FACT_LENGTH = 240
  MAX_ERA_SLUG_LENGTH = 60
  MAX_BIG_NUMBER_LENGTH = 16
  MAX_BIG_NUMBER_CAPTION_LENGTH = 120

  # Where a stop lights up on the History map (slice W3), chosen by staff; nil is "not on the map".
  # The five Guam homes, the island companies, and the stops that show more than one place. The
  # public map (GuamVillageRouteMap.tsx MAP_STOP_TARGETS) draws each one; the database CHECK
  # history_milestones_map_stop_known holds the same list.
  MAP_STOPS = %w[
    east_hagatna asan tamuning anigua harmon guam_island_wide micronesia
    saipan palau american_samoa harmon_american_samoa all_islands
  ].freeze

  # `media` is the archival plate (logos, mounted prints; spec §2 item 6 rules). The small
  # milestone photo is a separate, stricter slot: open-safe media only (p1.14).
  belongs_to :media, class_name: "MediaAsset", optional: true
  open_page_photo_slot :photo_media, label: "a heritage road milestone photo", slot: "history_photo"

  before_validation :normalize_fields
  before_validation :generate_era_slug, on: :create

  validates :year_label, presence: true
  validates :era_slug,
            presence: true,
            uniqueness: true,
            format: {
              with: /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/,
              message: "must use lowercase letters, numbers, and hyphens"
            }
  validates :era_slug, length: { maximum: MAX_ERA_SLUG_LENGTH }
  validates :stop_location, presence: true
  validates :map_stop, inclusion: { in: MAP_STOPS, message: "isn't a place on the map" }, allow_nil: true
  validates :big_number, length: { maximum: MAX_BIG_NUMBER_LENGTH }
  validates :big_number_caption, length: { maximum: MAX_BIG_NUMBER_CAPTION_LENGTH }
  validates :title, presence: true
  validates :body, presence: true
  validates :sort_order,
            presence: true,
            numericality: {
              only_integer: true,
              greater_than_or_equal_to: 0,
              less_than_or_equal_to: 2_147_483_647
            }
  validates :active, inclusion: { in: [ true, false ] }

  validate :validate_open_corporate_media_compliance
  validate :validate_facts

  scope :active_ordered, lambda {
    where(active: true).includes(:media, :photo_media).order(sort_order: :asc, id: :asc)
  }
  scope :admin_ordered, -> { includes(:media, :photo_media).order(sort_order: :asc, id: :asc) }

  private

  def normalize_fields
    self.year_label = year_label.to_s.strip
    self.era_slug = era_slug.to_s.strip.downcase
    self.stop_location = stop_location.to_s.strip
    self.title = title.to_s.strip
    self.body = body.to_s.strip
    self.map_stop = map_stop.to_s.strip.presence
    self.big_number = big_number.to_s.strip.presence
    self.big_number_caption = big_number_caption.to_s.strip.presence
    self.facts = normalized_facts
  end

  # Staff never type the era slug (it only names the stop in links and the seed bundle): a new stop
  # gets one from its year and title, made unique with -2, -3, ... It never changes afterwards.
  def generate_era_slug
    return if era_slug.present?

    base = "#{year_label} #{title}".parameterize[0, MAX_ERA_SLUG_LENGTH - 4].to_s.delete_suffix("-").presence || "stop"
    candidate = base
    suffix = 1
    while HistoryMilestone.exists?(era_slug: candidate)
      suffix += 1
      candidate = "#{base}-#{suffix}"
    end
    self.era_slug = candidate
  end

  def normalized_facts
    raw = facts
    return [] if raw.nil?
    return raw unless raw.is_a?(Array)

    raw.map { |fact| fact.is_a?(String) ? fact.strip : fact }.reject { |fact| fact.is_a?(String) && fact.empty? }
  end

  def validate_facts
    unless facts.is_a?(Array)
      errors.add(:facts, "must be a list of short sentences")
      return
    end

    errors.add(:facts, "can hold at most #{MAX_FACTS} facts") if facts.size > MAX_FACTS
    facts.each do |fact|
      unless fact.is_a?(String)
        errors.add(:facts, "must contain only text")
        next
      end
      errors.add(:facts, "must each be #{MAX_FACT_LENGTH} characters or fewer") if fact.length > MAX_FACT_LENGTH
    end
  end

  def validate_open_corporate_media_compliance
    validate_media_slot(:media_id, slot: "history")
  end
end
