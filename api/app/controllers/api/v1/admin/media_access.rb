module Api
  module V1
    module Admin
      # Shared by the media library and upload endpoints (slice M1): the classification answers they
      # accept, the media.rights rule and plain-language errors.
      module MediaAccess
        RIGHTS_REQUIRED_MESSAGE =
          "Only the Owner or a marketing lead can mark a photo as cleared for the live site " \
          "(\"Ambros owns it\", \"We have permission\" or \"Supplier approved\"). Save it as not cleared yet, " \
          "and ask them to clear it.".freeze

        private

        def classification_params
          source = params[:media_asset].is_a?(ActionController::Parameters) ? params[:media_asset] : params
          source.permit(*MediaAsset::CLASSIFICATION_ATTRIBUTES)
        end

        def can_clear_rights?
          current_ability.can?("media.rights", :manage)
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

        def render_rights_required
          render_plain_error(:forbidden, "media_rights_required", RIGHTS_REQUIRED_MESSAGE)
        end

        def render_plain_error(status, code, message, **extra)
          error = { forbidden: "forbidden", not_found: "not_found", conflict: "conflict",
                    service_unavailable: "storage_unavailable" }.fetch(status, "validation_failed")
          render json: { error: error, code: code, message: message, **extra }, status: status
        end

        # The attachment guard words its own errors as whole sentences (`plain: true`); every other
        # error keeps Rails's "Field message" form.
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
