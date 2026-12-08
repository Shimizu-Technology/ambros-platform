class HistoryMilestone < ApplicationRecord
  include TriggersNetlifyRebuild

  belongs_to :media, class_name: "MediaAsset", optional: true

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

  scope :active_ordered, -> { where(active: true).includes(:media).order(sort_order: :asc, id: :asc) }
  scope :admin_ordered, -> { includes(:media).order(sort_order: :asc, id: :asc) }

  private

  def normalize_fields
    self.year_label = year_label.to_s.strip
    self.era_slug = era_slug.to_s.strip.downcase
    self.stop_location = stop_location.to_s.strip
    self.title = title.to_s.strip
    self.body = body.to_s.strip
  end

  def validate_open_corporate_media_compliance
    return if media_id.nil?

    if media.nil?
      errors.add(:media, "must reference an existing media asset")
      return
    end

    unless MediaAsset::OPEN_CORPORATE_HERO_SCOPES.include?(media.usage_scope)
      errors.add(:media, "must use open_corporate or archival_corporate usage_scope on an open corporate history milestone")
    end

    if media.depicts_alcohol_or_tobacco?
      errors.add(:media, "cannot depict alcohol or tobacco on an open corporate history milestone")
    end

    return if media.serveable_in_current_mode?

    errors.add(
      :media,
      "cannot be attached in production until license_status is licensed or ambros_official and supplier clearance is complete"
    )
  end
end
