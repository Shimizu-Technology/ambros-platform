class HeroMosaicTile < ApplicationRecord
  include TriggersNetlifyRebuild

  FOCAL_POINT_FORMAT = /\A(100|[1-9]?\d)% (100|[1-9]?\d)%\z/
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
      .merge(MediaAsset.open_page_safe(mode: mode))
      .includes(:media_asset)
      .select { |tile| tile.media_asset.open_page_safe?(mode: mode) }
  end

  # Replaces the ordered list in one go. `delete_all` skips callbacks, so the static rebuild
  # is triggered explicitly (also when the list is emptied). Every row is saved through the
  # open-page validation, so one unsafe photo raises RecordInvalid and rolls back the caller.
  def self.replace_all!(rows)
    delete_all
    rows.each_with_index do |row, index|
      create!(media_asset: row.fetch(:media_asset), focal_point: row[:focal_point], sort_order: index)
    end
    # Enqueue only once the surrounding transaction commits (never for a rolled-back save).
    ActiveRecord.after_all_transactions_commit do
      NetlifyRebuildHookService.trigger_debounced(reason: "HeroMosaicTile")
    end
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
