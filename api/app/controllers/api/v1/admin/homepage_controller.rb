module Api
  module V1
    module Admin
      # The Ambros homepage (`ambros.homepage`): hero copy and photos, the mosaic, the brands-door
      # and team photos and captions, the footer greeting and the Current Guam bridge copy.
      class HomepageController < SiteSettingSectionsController
        private

        def permission_key = "ambros.homepage"
        def own_fields = HOMEPAGE_FIELDS
        def foreign_fields = LEGAL_FIELDS
        def response_root = :homepage
        def audit_action = "homepage.updated"

        def serialize(setting)
          {
            hero_eyebrow: setting.hero_eyebrow,
            hero_headline: setting.hero_headline,
            hero_subheadline: setting.hero_subheadline,
            hero_then_label: setting.hero_then_label,
            hero_now_label: setting.hero_now_label,
            hero_then_media_id: setting.hero_then_media_id,
            hero_now_media_id: setting.hero_now_media_id,
            hero_then_media: media_ref(setting.hero_then_media),
            hero_now_media: media_ref(setting.hero_now_media),
            hero_mosaic_target_media_id: setting.hero_mosaic_target_media_id,
            hero_mosaic_target_media: media_ref(setting.hero_mosaic_target_media),
            brands_door_media_id: setting.brands_door_media_id,
            brands_door_media: media_ref(setting.brands_door_media),
            team_media_id: setting.team_media_id,
            team_media: media_ref(setting.team_media),
            hero_mosaic_caption: setting.hero_mosaic_caption,
            team_media_caption: setting.team_media_caption,
            hero_mosaic_tiles: HeroMosaicTile.ordered.includes(:media_asset).map do |tile|
              {
                id: tile.id,
                media_asset_id: tile.media_asset_id,
                focal_point: tile.focal_point,
                sort_order: tile.sort_order,
                media_asset: serialize_media_ref(tile.media_asset)
              }
            end,
            footer_greeting: setting.footer_greeting,
            current_guam_bridge_copy: setting.current_guam_bridge_copy
          }.merge(common_fields(setting))
        end

        def media_ref(asset)
          asset ? serialize_media_ref(asset) : nil
        end
      end
    end
  end
end
