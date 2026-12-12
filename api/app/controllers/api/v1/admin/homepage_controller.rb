module Api
  module V1
    module Admin
      # The Ambros homepage (`ambros.homepage`): hero copy and photos, the mosaic, the brands-door
      # and team photos and captions, the "Then and now" words, the four company cards, the founder
      # story photos and the footer greeting. (The old Current Guam bridge copy was shown nowhere,
      # so this screen no longer offers it; its column stays for the seed bundle.)
      class HomepageController < SiteSettingSectionsController
        private

        def permission_key = "ambros.homepage"
        def own_fields = HOMEPAGE_FIELDS
        def foreign_fields = LEGAL_FIELDS + REWARDS_FIELDS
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
            then_now_heading: setting.then_now_heading,
            then_now_lede: setting.then_now_lede,
            then_caption_title: setting.then_caption_title,
            then_caption_text: setting.then_caption_text,
            now_caption_title: setting.now_caption_title,
            now_caption_text: setting.now_caption_text,
            company_cards: setting.ordered_company_cards,
            founder_media_id: setting.founder_media_id,
            founder_media: media_ref(setting.founder_media),
            founder_family_media_id: setting.founder_family_media_id,
            founder_family_media: media_ref(setting.founder_family_media)
          }.merge(common_fields(setting))
        end

        def media_ref(asset)
          asset ? serialize_media_ref(asset) : nil
        end
      end
    end
  end
end
