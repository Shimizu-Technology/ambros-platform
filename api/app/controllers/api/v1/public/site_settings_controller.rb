module Api
  module V1
    module Public
      class SiteSettingsController < ApplicationController
        def show
          setting = SiteSetting.current

          render json: {
            site_settings: serialize_public_site_settings(setting)
          }
        end

        private

        def serialize_public_site_settings(setting)
          {
            age_gate_copy_version: setting.age_gate_copy_version,
            hero_eyebrow: setting.hero_eyebrow,
            hero_headline: setting.hero_headline,
            hero_subheadline: setting.hero_subheadline,
            hero_then_label: setting.hero_then_label,
            hero_now_label: setting.hero_now_label,
            # Then/now are homepage photos: the same open-page rule as their attach check.
            hero_then_media: setting.hero_then_media&.open_page_payload,
            hero_now_media: setting.hero_now_media&.open_page_payload,
            hero_mosaic: setting.public_hero_mosaic,
            brands_door_media: setting.public_open_page_media(:brands_door_media),
            team_media: setting.public_open_page_media(:team_media),
            # Short visible captions; the full alt text stays on each <img>.
            hero_mosaic_caption: setting.hero_mosaic_caption,
            team_media_caption: setting.team_media_caption,
            responsible_drinking_notice: setting.responsible_drinking_notice,
            current_guam_bridge_copy: setting.current_guam_bridge_copy,
            terms_markdown: setting.terms_markdown,
            privacy_markdown: setting.privacy_markdown,
            applicant_privacy_notice: setting.applicant_privacy_notice,
            footer_greeting: setting.footer_greeting,
            updated_at: setting.updated_at.iso8601
          }
        end
      end
    end
  end
end
