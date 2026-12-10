class CommunityInitiative < ApplicationRecord
  include MediaSlotAttachment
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
    validate_media_slot(:media_id, slot: "community")
  end
end
