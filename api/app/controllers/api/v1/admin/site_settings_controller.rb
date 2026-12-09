module Api
  module V1
    module Admin
      class SiteSettingsController < BaseController
        before_action :require_super_admin!

        def show
          setting = SiteSetting.current
          render json: { site_settings: serialize_site_settings(setting) }
        end

        def update
          setting = SiteSetting.current
          previous_copy_version = setting.age_gate_copy_version

          ActiveRecord::Base.transaction do
            setting.assign_attributes(site_settings_params)
            setting.updated_by_staff_user_id = current_staff_user.id
            changed_fields = setting.changed.reject { |f| f == "updated_by_staff_user_id" }.sort
            setting.save!
            changed_fields = (changed_fields + [ "hero_mosaic_tiles" ]).sort if replace_hero_mosaic_tiles!

            AuditLog.record!(
              actor: current_staff_user,
              action: "site_settings.updated",
              target_type: "SiteSetting",
              target_id: setting.id,
              metadata: {
                updated_fields: changed_fields,
                age_gate_copy_version_changed: previous_copy_version != setting.age_gate_copy_version,
                previous_age_gate_copy_version: previous_copy_version,
                new_age_gate_copy_version: setting.age_gate_copy_version
              },
              request_id: request.request_id
            )
          end

          setting.reload
          render json: { site_settings: serialize_site_settings(setting) }
        rescue InvalidMosaicPayload => e
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: e.message,
            details: { hero_mosaic_tiles: [ e.message ] }
          }, status: :unprocessable_content
        rescue ActiveRecord::RecordInvalid => e
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: e.record.errors.full_messages.to_sentence,
            details: e.record.errors.messages
          }, status: :unprocessable_content
        end

        class InvalidMosaicPayload < StandardError; end

        private

        # Replaces the ordered mosaic list when `hero_mosaic_tiles` is present. Each row goes
        # through HeroMosaicTile validation (the open-safe invariant), so one unsafe photo
        # rolls the whole update back with 422.
        def replace_hero_mosaic_tiles!
          source = params[:site_settings].is_a?(ActionController::Parameters) ? params[:site_settings] : params
          return false unless source.key?(:hero_mosaic_tiles)

          raw_tiles = source[:hero_mosaic_tiles]
          raw_tiles = [] if raw_tiles.blank?
          unless raw_tiles.is_a?(Array)
            raise InvalidMosaicPayload, "hero_mosaic_tiles must be an array"
          end
          if raw_tiles.size > HeroMosaicTile::MAX_TILES
            raise InvalidMosaicPayload, "hero_mosaic_tiles cannot exceed #{HeroMosaicTile::MAX_TILES} photos"
          end

          rows = raw_tiles.map do |raw|
            entry = raw.respond_to?(:permit) ? raw.permit(:media_asset_id, :focal_point) : raw
            media_id = entry[:media_asset_id] || entry["media_asset_id"]
            raise InvalidMosaicPayload, "Each mosaic tile needs a media_asset_id" if media_id.blank?

            { media_asset_id: media_id.to_i, focal_point: entry[:focal_point] || entry["focal_point"] }
          end

          if rows.map { |row| row[:media_asset_id] }.uniq.size != rows.size
            raise InvalidMosaicPayload, "A photo can appear in the mosaic only once"
          end

          HeroMosaicTile.delete_all
          rows.each_with_index do |row, index|
            HeroMosaicTile.create!(
              media_asset: MediaAsset.find_by(id: row[:media_asset_id]),
              focal_point: row[:focal_point],
              sort_order: index
            )
          end
          true
        end

        def site_settings_params
          source = params[:site_settings].is_a?(ActionController::Parameters) ? params[:site_settings] : params
          source.permit(
            :age_gate_copy_version,
            :hero_eyebrow,
            :hero_headline,
            :hero_subheadline,
            :hero_then_label,
            :hero_now_label,
            :hero_then_media_id,
            :hero_now_media_id,
            :hero_mosaic_target_media_id,
            :responsible_drinking_notice,
            :current_guam_bridge_copy,
            :terms_markdown,
            :privacy_markdown,
            :applicant_privacy_notice,
            :footer_greeting
          )
        end

        def serialize_site_settings(setting)
          {
            id: setting.id,
            age_gate_copy_version: setting.age_gate_copy_version,
            hero_eyebrow: setting.hero_eyebrow,
            hero_headline: setting.hero_headline,
            hero_subheadline: setting.hero_subheadline,
            hero_then_label: setting.hero_then_label,
            hero_now_label: setting.hero_now_label,
            hero_then_media_id: setting.hero_then_media_id,
            hero_now_media_id: setting.hero_now_media_id,
            hero_then_media: setting.hero_then_media ? serialize_media_ref(setting.hero_then_media) : nil,
            hero_now_media: setting.hero_now_media ? serialize_media_ref(setting.hero_now_media) : nil,
            hero_mosaic_target_media_id: setting.hero_mosaic_target_media_id,
            hero_mosaic_target_media: setting.hero_mosaic_target_media ? serialize_media_ref(setting.hero_mosaic_target_media) : nil,
            hero_mosaic_tiles: HeroMosaicTile.ordered.includes(:media_asset).map do |tile|
              {
                id: tile.id,
                media_asset_id: tile.media_asset_id,
                focal_point: tile.focal_point,
                sort_order: tile.sort_order,
                media_asset: serialize_media_ref(tile.media_asset)
              }
            end,
            responsible_drinking_notice: setting.responsible_drinking_notice,
            current_guam_bridge_copy: setting.current_guam_bridge_copy,
            terms_markdown: setting.terms_markdown,
            privacy_markdown: setting.privacy_markdown,
            applicant_privacy_notice: setting.applicant_privacy_notice,
            footer_greeting: setting.footer_greeting,
            updated_by_staff_user_id: setting.updated_by_staff_user_id,
            created_at: setting.created_at.iso8601,
            updated_at: setting.updated_at.iso8601
          }
        end

        def serialize_media_ref(asset)
          {
            id: asset.id,
            object_key: asset.object_key,
            url: asset.resolved_url,
            alt_text: asset.alt_text,
            license_status: asset.license_status,
            usage_scope: asset.usage_scope,
            depicts_alcohol_or_tobacco: asset.depicts_alcohol_or_tobacco,
            needs_supplier_clearance: asset.needs_supplier_clearance,
            shows_minors: asset.shows_minors,
            serveable_in_current_mode: asset.serveable_in_current_mode?,
            mosaic_safe: asset.mosaic_safe?
          }
        end
      end
    end
  end
end
