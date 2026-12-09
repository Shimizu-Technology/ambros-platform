module Api
  module V1
    module Admin
      class MediaAssetsController < BaseController
        before_action :require_media_access!
        before_action :set_media_asset, only: %i[update]

        def index
          assets = MediaAsset.order(created_at: :desc, id: :desc)
          assets = assets.open_corporate_eligible if params[:eligible_for].to_s == "open_corporate"
          assets = assets.open_page_safe if %w[mosaic open_page].include?(params[:eligible_for].to_s)
          render json: {
            media_assets: assets.map { |asset| serialize_media_asset(asset) }
          }
        end

        def create
          asset = nil
          ActiveRecord::Base.transaction do
            asset = MediaAsset.create!(media_asset_params)

            AuditLog.record!(
              actor: current_staff_user,
              action: "media_asset.created",
              target_type: "MediaAsset",
              target_id: asset.id,
              metadata: {
                object_key: asset.object_key,
                license_status: asset.license_status,
                usage_scope: asset.usage_scope,
                depicts_alcohol_or_tobacco: asset.depicts_alcohol_or_tobacco,
                needs_supplier_clearance: asset.needs_supplier_clearance,
                shows_minors: asset.shows_minors
              },
              request_id: request.request_id
            )
          end

          render json: { media_asset: serialize_media_asset(asset) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A media asset with that object_key already exists."
          }, status: :unprocessable_content
        end

        def update
          ActiveRecord::Base.transaction do
            @media_asset.assign_attributes(media_asset_params)
            changed_fields = @media_asset.changed.sort
            @media_asset.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "media_asset.updated",
              target_type: "MediaAsset",
              target_id: @media_asset.id,
              metadata: {
                updated_fields: changed_fields,
                license_status: @media_asset.license_status,
                usage_scope: @media_asset.usage_scope,
                depicts_alcohol_or_tobacco: @media_asset.depicts_alcohol_or_tobacco,
                needs_supplier_clearance: @media_asset.needs_supplier_clearance,
                shows_minors: @media_asset.shows_minors
              },
              request_id: request.request_id
            )
          end

          render json: { media_asset: serialize_media_asset(@media_asset) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A media asset with that object_key already exists."
          }, status: :unprocessable_content
        end

        private

        def require_media_access!
          return if current_ability.manage_media_assets?

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_role",
            message: "Super Admin or Marketing access is required to manage media assets."
          )
        end

        def set_media_asset
          @media_asset = MediaAsset.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: {
            error: "not_found",
            code: "media_asset_not_found",
            message: "Media asset not found."
          }, status: :not_found
        end

        def media_asset_params
          source = params[:media_asset].is_a?(ActionController::Parameters) ? params[:media_asset] : params
          source.permit(
            :object_key,
            :public_url,
            :alt_text,
            :license_status,
            :depicts_alcohol_or_tobacco,
            :needs_supplier_clearance,
            :shows_minors,
            :usage_scope
          )
        end

        def serialize_media_asset(asset)
          {
            id: asset.id,
            object_key: asset.object_key,
            public_url: asset.public_url,
            url: asset.resolved_url,
            alt_text: asset.alt_text,
            license_status: asset.license_status,
            depicts_alcohol_or_tobacco: asset.depicts_alcohol_or_tobacco,
            needs_supplier_clearance: asset.needs_supplier_clearance,
            shows_minors: asset.shows_minors,
            usage_scope: asset.usage_scope,
            serveable_in_current_mode: asset.serveable_in_current_mode?,
            mosaic_safe: asset.open_page_safe?,
            open_page_safe: asset.open_page_safe?,
            created_at: asset.created_at.iso8601,
            updated_at: asset.updated_at.iso8601
          }
        end

        def render_validation_error(record)
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: record.errors.full_messages.to_sentence,
            details: record.errors.messages
          }, status: :unprocessable_content
        end
      end
    end
  end
end
