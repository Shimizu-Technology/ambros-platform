class CommunityInitiative < ApplicationRecord
  include TriggersNetlifyRebuild

  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/

  belongs_to :media, class_name: "MediaAsset", optional: true

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true, format: { with: SLUG_FORMAT }
  validates :title, presence: true
  validates :body, presence: true
  validates :sort_order, presence: true, numericality: { only_integer: true }
  validates :active, inclusion: { in: [ true, false ] }

  validate :validate_open_corporate_media

  scope :active_ordered, -> { where(active: true).order(:sort_order, :id) }

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase
    self.title = title.to_s.strip
    self.metric_highlight = metric_highlight.to_s.strip.presence
    self.body = body.to_s.strip
  end

  def validate_open_corporate_media
    return if media_id.nil?

    if media.nil?
      errors.add(:media, "must reference an existing media asset")
      return
    end
    errors.add(:media, MediaAsset::NOT_READY_MESSAGE) if !media.ready? && (new_record? || will_save_change_to_media_id?)

    unless MediaAsset::OPEN_CORPORATE_HERO_SCOPES.include?(media.usage_scope)
      errors.add(:media, "must use open_corporate or archival_corporate usage_scope for community initiatives")
    end

    if media.depicts_alcohol_or_tobacco?
      errors.add(:media, "cannot depict alcohol or tobacco on an open community initiative")
    end

    unless media.serveable_in_current_mode?
      errors.add(
        :media,
        "cannot be attached in production until license_status is licensed or ambros_official and supplier clearance is complete"
      )
    end
  end
end
