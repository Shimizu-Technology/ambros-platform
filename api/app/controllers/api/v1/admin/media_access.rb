module Api
  module V1
    module Admin
      # Shared by the media upload (and, from slice M1c, library) endpoints: the classification
      # answers they accept and plain-language errors.
      module MediaAccess
        private

        def classification_params
          source = params[:media_asset].is_a?(ActionController::Parameters) ? params[:media_asset] : params
          source.permit(*MediaAsset::CLASSIFICATION_ATTRIBUTES)
        end

        def classification_metadata(asset)
          {
            license_status: asset.license_status,
            usage_scope: asset.usage_scope,
            depicts_alcohol_or_tobacco: asset.depicts_alcohol_or_tobacco,
            needs_supplier_clearance: asset.needs_supplier_clearance,
            shows_minors: asset.shows_minors
          }
        end

        def render_plain_error(status, code, message, **extra)
          error = { forbidden: "forbidden", not_found: "not_found", conflict: "conflict",
                    service_unavailable: "storage_unavailable" }.fetch(status, "validation_failed")
          render json: { error: error, code: code, message: message, **extra }, status: status
        end

        # Errors flagged `plain: true` are already whole sentences; every other error keeps Rails's
        # "Field message" form.
        def render_media_validation_error(record)
          sentences = record.errors.map { |error| error.options[:plain] ? error.message : error.full_message }
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: sentences.uniq.join(" "),
            details: record.errors.messages
          }, status: :unprocessable_content
        end
      end
    end
  end
end
