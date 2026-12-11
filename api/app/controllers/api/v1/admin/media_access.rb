module Api
  module V1
    module Admin
      # Shared by the media library and upload endpoints (slice M1): the classification answers they
      # accept, the media.rights rule and plain-language errors.
      module MediaAccess
        RIGHTS_REQUIRED_MESSAGE =
          "Only the Owner or a marketing lead can approve a photo someone else owns for the live site " \
          "(\"We have permission\" or \"Supplier photo, approved\"). Save it as waiting for approval, " \
          "and ask them to approve it.".freeze

        private

        def classification_params
          source = params[:media_asset].is_a?(ActionController::Parameters) ? params[:media_asset] : params
          source.permit(*MediaAsset::CLASSIFICATION_ATTRIBUTES)
        end

        def can_clear_rights?
          current_ability.can?("media.rights", :manage)
        end

        # "Supplier photo, approved" (slice M-Rights), sent beside the answers with an optional note.
        def supplier_approval_requested?
          ActiveModel::Type::Boolean.new.cast(answers_source[:supplier_approved]) == true
        end

        # The owner answer moved off "Supplier photo, approved" without changing the license.
        def supplier_approval_withdrawn?
          ActiveModel::Type::Boolean.new.cast(answers_source[:supplier_approved]) == false
        end

        def supplier_approval_note
          note = answers_source[:supplier_approval_note]
          note.is_a?(String) ? note : nil
        end

        def answers_source
          params[:media_asset].is_a?(ActionController::Parameters) ? params[:media_asset] : params
        end

        # The brand whose rule applies (slice M3): a saved brand, or, while staff create a brand or
        # change its kind, an unsaved one of the chosen category (the rule only reads the category
        # and the tobacco flag). The picker, the upload check and finalize all read it this way.
        def slot_brand(brand_id, brand_category_id)
          brand_id = StaffAbility.strict_id(brand_id)
          brand_category_id = StaffAbility.strict_id(brand_category_id)
          brand = Brand.includes(:brand_category).find_by(id: brand_id) if brand_id
          return brand if brand_category_id.nil?

          category = BrandCategory.find_by(id: brand_category_id)
          return brand if category.nil?

          # The kind decides the tobacco flag, as Brand#validate_tobacco_compliance does: a brand moved
          # out of tobacco is no longer a corporate-only listing.
          Brand.new(brand_category: category, is_tobacco_corporate_only: category.tobacco?)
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

        # Whole sentences only (MediaAsset#plain_error_messages), never Rails's "Field message" form.
        # The attachment guard's errors are whole sentences already (`plain: true`).
        def render_media_validation_error(record)
          sentences = record.respond_to?(:plain_error_messages) ? record.plain_error_messages : [ "This photo couldn't be saved. Try again." ]
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: sentences.join(" "),
            details: record.errors.messages
          }, status: :unprocessable_content
        end
      end
    end
  end
end
