class HeroMosaicTile < ApplicationRecord
  include TriggersNetlifyRebuild

  FOCAL_POINT_FORMAT = /\A\d{1,3}% \d{1,3}%\z/
  MAX_TILES = 60

  belongs_to :media_asset

  validates :media_asset_id, uniqueness: true
  validates :sort_order, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validates :focal_point, format: { with: FOCAL_POINT_FORMAT }, allow_nil: true
  validate :media_asset_must_be_mosaic_safe

  before_validation :normalize_focal_point

  scope :ordered, -> { order(:sort_order, :id) }

  # Read-time filter for the public mosaic. Re-checks the invariant on every request so a
  # photo flagged after it was added disappears from the public mosaic immediately.
  def self.public_tiles(mode: PlatformMode.current)
    ordered
      .joins(:media_asset)
      .merge(MediaAsset.mosaic_safe(mode: mode))
      .includes(:media_asset)
      .select { |tile| tile.media_asset.mosaic_safe?(mode: mode) }
  end

  private

  def normalize_focal_point
    self.focal_point = focal_point.to_s.strip.presence
  end

  def media_asset_must_be_mosaic_safe
    if media_asset.nil?
      errors.add(:media_asset, "must reference an existing media asset") if media_asset_id.present?
      return
    end

    media_asset.mosaic_refusal_reasons.each do |reason|
      errors.add(:media_asset, "#{reason} on the open homepage mosaic")
    end

    unless media_asset.serveable_in_current_mode?
      errors.add(
        :media_asset,
        "cannot be added to the mosaic in production until license_status is licensed or ambros_official"
      )
    end
  end
end
