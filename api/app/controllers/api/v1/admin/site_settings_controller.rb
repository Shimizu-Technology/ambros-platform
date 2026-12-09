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
          # Shape-check the mosaic list before touching anything (422 on malformed input).
          tile_rows = parse_hero_mosaic_tiles

          ActiveRecord::Base.transaction do
            # Row lock on the singleton serializes concurrent saves, including whole-list
            # mosaic replacements that would otherwise interleave their delete/insert.
            setting.lock!
            previous_copy_version = setting.age_gate_copy_version
            setting.assign_attributes(site_settings_params)
            setting.updated_by_staff_user_id = current_staff_user.id
            changed_fields = setting.changed.reject { |f| f == "updated_by_staff_user_id" }.sort
            setting.save!
            unless tile_rows.nil?
              HeroMosaicTile.replace_all!(tile_rows)
              changed_fields = (changed_fields + [ "hero_mosaic_tiles" ]).sort
            end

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

        # Parses `hero_mosaic_tiles` when present (nil when absent, so the saved list is kept).
        # `[]` clears the list. Anything that is not an array of objects is a 422, so malformed
        # input (`false`, a string, a list of strings) never wipes the saved mosaic. Each row is
        # then saved through HeroMosaicTile validation (the open-page rule), so one unsafe photo
        # rolls the whole update back with 422.
        def parse_hero_mosaic_tiles
          source = params[:site_settings].is_a?(ActionController::Parameters) ? params[:site_settings] : params
          return nil unless source.key?(:hero_mosaic_tiles)

          raw_tiles = source[:hero_mosaic_tiles]
          raw_tiles = [] if raw_tiles.nil?
          raise InvalidMosaicPayload, "hero_mosaic_tiles must be an array" unless raw_tiles.is_a?(Array)
          if raw_tiles.size > HeroMosaicTile::MAX_TILES
            raise InvalidMosaicPayload, "hero_mosaic_tiles cannot exceed #{HeroMosaicTile::MAX_TILES} photos"
          end

          rows = raw_tiles.map do |raw|
            unless raw.is_a?(ActionController::Parameters) || raw.is_a?(Hash)
              raise InvalidMosaicPayload, "Each mosaic tile must be an object with a media_asset_id"
            end

            entry = raw.respond_to?(:permit) ? raw.permit(:media_asset_id, :focal_point) : raw.with_indifferent_access
            media_id = entry[:media_asset_id]
            unless media_id.to_s.match?(/\A\d+\z/)
              raise InvalidMosaicPayload, "Each mosaic tile needs a numeric media_asset_id"
            end

            { media_asset_id: media_id.to_i, focal_point: entry[:focal_point] }
          end

          if rows.map { |row| row[:media_asset_id] }.uniq.size != rows.size
            raise InvalidMosaicPayload, "A photo can appear in the mosaic only once"
          end

          rows.map do |row|
            { media_asset: MediaAsset.find_by(id: row[:media_asset_id]), focal_point: row[:focal_point] }
          end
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
            :brands_door_media_id,
            :team_media_id,
            :hero_mosaic_caption,
            :team_media_caption,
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
            brands_door_media_id: setting.brands_door_media_id,
            brands_door_media: setting.brands_door_media ? serialize_media_ref(setting.brands_door_media) : nil,
            team_media_id: setting.team_media_id,
            team_media: setting.team_media ? serialize_media_ref(setting.team_media) : nil,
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
            mosaic_safe: asset.open_page_safe?,
            open_page_safe: asset.open_page_safe?
          }
        end
      end
    end
  end
end
