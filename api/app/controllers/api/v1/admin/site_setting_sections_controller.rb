module Api
  module V1
    module Admin
      # The singleton site_settings row is served by three endpoints with separate permissions
      # (spec §3a): /admin/homepage (`ambros.homepage`), /admin/site_settings
      # (`admin.site_settings`, sensitive) and /admin/reward_rules (`current.rewards_catalog`). Each
      # reads and writes only its own columns, and a request that names a column belonging to
      # another endpoint gets 403.
      class SiteSettingSectionsController < BaseController
        HOMEPAGE_FIELDS = %w[
          hero_eyebrow hero_headline hero_subheadline
          hero_then_label hero_now_label hero_then_media_id hero_now_media_id
          hero_mosaic_target_media_id hero_mosaic_caption hero_mosaic_tiles
          brands_door_media_id team_media_id team_media_caption
          footer_greeting
          then_now_heading then_now_lede then_caption_title then_caption_text now_caption_title now_caption_text
          company_cards founder_media_id founder_family_media_id
        ].freeze

        # Fields that are lists of objects, permitted with their own keys.
        NESTED_FIELDS = { "company_cards" => %i[branch_slug name detail label] }.freeze

        # The applicant notice version and each "Last updated" stamp are set by the server only.
        LEGAL_FIELDS = %w[
          terms_markdown privacy_markdown applicant_privacy_notice eeo_statement accommodation_contact
          current_terms_markdown current_privacy_markdown current_official_rules_markdown
          current_support_email current_support_phone current_support_label
          responsible_drinking_notice age_gate_copy_version
        ].freeze

        # The Rewards rules (`current.rewards_catalog`): the optional daily points limit and the
        # store visit rules (slice R4, StoreVisitRules).
        REWARDS_FIELDS = %w[
          rewards_daily_points_cap rewards_visit_window_minutes rewards_visit_days_ahead
          rewards_visit_same_day rewards_visit_lead_minutes rewards_missed_visit_policy
        ].freeze

        PARAM_ROOTS = %w[site_settings homepage site_setting reward_rules].freeze

        class InvalidMosaicPayload < StandardError; end

        wrap_parameters false

        before_action :require_section_permission!
        before_action :refuse_foreign_columns!, only: %i[update]

        def show
          render json: { response_root => serialize(SiteSetting.current) }
        end

        def update
          setting = SiteSetting.current
          tile_rows = own_fields.include?("hero_mosaic_tiles") ? parse_hero_mosaic_tiles : nil

          ActiveRecord::Base.transaction do
            # Row lock on the singleton serializes concurrent saves, including whole-list mosaic
            # replacements that would otherwise interleave their delete/insert.
            setting.lock!
            previous_copy_version = setting.age_gate_copy_version
            setting.assign_attributes(permitted_attributes)
            setting.updated_by_staff_user_id = current_staff_user.id
            changed_fields = setting.changed.reject { |f| f == "updated_by_staff_user_id" }.sort
            setting.save!
            unless tile_rows.nil?
              HeroMosaicTile.replace_all!(tile_rows)
              changed_fields = (changed_fields + [ "hero_mosaic_tiles" ]).sort
            end

            AuditLog.record!(
              actor: current_staff_user,
              action: audit_action,
              target_type: "SiteSetting",
              target_id: setting.id,
              metadata: audit_metadata(changed_fields, previous_copy_version, setting),
              request_id: request.request_id
            )
          end

          setting.reload
          render json: { response_root => serialize(setting) }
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

        private

        # Subclasses define: permission_key, own_fields, foreign_fields, response_root,
        # audit_action, serialize(setting).
        def audit_metadata(changed_fields, _previous_copy_version, _setting)
          { updated_fields: changed_fields }
        end

        def require_section_permission!
          return if current_ability.can?(permission_key, required_level)

          render_permission_denied
        end

        def refuse_foreign_columns!
          named = requested_keys & foreign_fields
          return if named.empty?

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "site_settings_column_forbidden",
            message: "This screen can't change #{named.sort.join(', ')}."
          )
        end

        # Every key the request names, at the top level and under any accepted root.
        def requested_keys
          [ request.request_parameters.to_h, request.query_parameters.to_h ].flat_map do |source|
            keys = source.keys.map(&:to_s)
            PARAM_ROOTS.each do |root|
              keys += source[root].keys.map(&:to_s) if source[root].is_a?(Hash)
            end
            keys
          end.uniq
        end

        def source_params
          PARAM_ROOTS.each do |root|
            return params[root] if params[root].is_a?(ActionController::Parameters)
          end
          params
        end

        def permitted_attributes
          scalar = own_fields - %w[hero_mosaic_tiles] - NESTED_FIELDS.keys
          nested = NESTED_FIELDS.slice(*own_fields).transform_keys(&:to_sym)
          permitted = source_params.permit(*scalar, **nested)
          # A nested list sent as something other than a list of objects (null included) is kept
          # as sent, so the model refuses it (422) instead of the field being silently dropped.
          nested.each_key do |field|
            next unless source_params.key?(field)

            raw = source_params[field]
            next if raw.is_a?(Array)

            permitted[field] = raw.is_a?(ActionController::Parameters) ? raw.to_unsafe_h : raw
          end
          permitted
        end

        # Parses `hero_mosaic_tiles` when present (nil when absent, so the saved list is kept).
        # `[]` clears the list. Anything that is not an array of objects is a 422, so malformed
        # input (`false`, a string, a list of strings) never wipes the saved mosaic. Each row is
        # then saved through HeroMosaicTile validation (the open-page rule), so one unsafe photo
        # rolls the whole update back with 422.
        def parse_hero_mosaic_tiles
          source = source_params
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
            open_page_safe: asset.open_page_safe?,
            waiting_for_approval: asset.waiting_for_approval?
          }
        end

        def common_fields(setting)
          {
            id: setting.id,
            updated_by_staff_user_id: setting.updated_by_staff_user_id,
            created_at: setting.created_at.iso8601,
            updated_at: setting.updated_at.iso8601
          }
        end
      end
    end
  end
end
