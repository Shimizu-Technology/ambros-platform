class HistoryMilestone < ApplicationRecord
  include MediaSlotAttachment
  include TriggersNetlifyRebuild
  include OpenPagePhotoSlot

  MAX_FACTS = 3
  MAX_FACT_LENGTH = 240

  # `media` is the archival plate (logos, mounted prints; spec §2 item 6 rules). The small
  # milestone photo is a separate, stricter slot: open-safe media only (p1.14).
  belongs_to :media, class_name: "MediaAsset", optional: true
  open_page_photo_slot :photo_media, label: "a heritage road milestone photo", slot: "history_photo"

  before_validation :normalize_fields

  validates :year_label, presence: true
  validates :era_slug,
            presence: true,
            uniqueness: true,
            format: {
              with: /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/,
              message: "must use lowercase letters, numbers, and hyphens"
            }
  validates :stop_location, presence: true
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
    self.facts = normalized_facts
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
