module Api
  module V1
    module Admin
      # Staff photo uploads (slice M1), in three calls:
      #   POST /admin/media_uploads                one presigned POST of the original to the private
      #                                            bucket's incoming/ prefix (never publicly readable);
      #   POST /admin/media_uploads/:id/finalize   alt text and the classification answers; creates the
      #                                            photo as `processing` (or starts a replacement) and
      #                                            queues MediaProcessingJob;
      #   GET  /admin/media_uploads/:id            the status poll.
      #
      # Who may upload (option (a)): anyone who manages a section with a photo slot, into that slot
      # (`slot`, plus `branch_id` for island slots), or anyone who manages the media library, with or
      # without a slot. Replacing a photo is library management (media.assets manage). Marking a
      # photo cleared for the live site also needs media.rights.
      class MediaUploadsController < BaseController
        include MediaAccess

        before_action :set_upload, only: %i[show finalize]

        def create
          purpose = params[:purpose].to_s.presence || "create"
          return render_plain_error(:unprocessable_content, "invalid_purpose", "Choose whether this is a new photo or a replacement.") unless MediaUpload::PURPOSES.include?(purpose)

          target = purpose == "replace" ? MediaAsset.find_by(id: params[:media_asset_id]) : nil
          return unless authorize_upload!(purpose, target)

          upload = MediaUpload.build_for(
            staff_user: current_staff_user, purpose: purpose, media_asset: target,
            original_filename: params[:filename], declared_content_type: params[:content_type],
            declared_byte_size: params[:byte_size].to_s.match?(/\A\d+\z/) ? params[:byte_size].to_i : nil,
            slot: params[:slot].presence, branch_id: StaffAbility.strict_id(params[:branch_id]),
            brand_id: StaffAbility.strict_id(params[:brand_id])
          )
          return render_upload_invalid(upload) unless upload.valid?

          presigned = PrivateDocumentStorage.presign_post(
            key: upload.incoming_object_key, content_type: upload.declared_content_type,
            min_bytes: MediaUpload::MIN_BYTE_SIZE, max_bytes: upload.declared_byte_size,
            expires_in: MediaUpload::TTL.to_i
          )
          ActiveRecord::Base.transaction do
            upload.save!
            AuditLog.record!(actor: current_staff_user, action: "media_upload.created", target_type: "MediaUpload",
                             target_id: upload.public_id,
                             metadata: { purpose: purpose, slot: upload.slot, media_asset_id: target&.id,
                                         declared_content_type: upload.declared_content_type,
                                         declared_byte_size: upload.declared_byte_size },
                             request_id: request.request_id)
          end

          render json: { media_upload: upload.payload, upload: { url: presigned[:url], fields: presigned[:fields] } },
                 status: :created
        rescue PrivateDocumentStorage::Error
          render_storage_unavailable
        end

        def show
          render json: { media_upload: @upload.payload, media_asset: @upload.media_asset&.admin_payload }
        end

        def finalize
          unless @upload.finalizable?
            message = @upload.expired? && @upload.status == "pending" ? "This upload took too long and expired. Upload the photo again." : "This upload was already finished."
            return render_plain_error(:unprocessable_content, "upload_not_pending", message)
          end
          return unless authorize_upload!(@upload.purpose, @upload.media_asset)

          stored = PrivateDocumentStorage.head_object(key: @upload.incoming_object_key)
          return render_plain_error(:unprocessable_content, "upload_missing", MediaProcessingJob::MISSING_FILE) if stored.nil?
          if stored[:content_length] > MediaUpload::MAX_BYTE_SIZE
            return render_plain_error(:unprocessable_content, "upload_too_large", MediaImageProcessor::MESSAGES.fetch("too_large_file"))
          end

          @upload.replace? ? finalize_replace : finalize_create
        rescue PrivateDocumentStorage::Error
          render_storage_unavailable
        end

        private

        def finalize_create
          asset = MediaAsset.new(classification_params.merge(
            status: "processing", kind: "image", object_key: "processing/#{@upload.public_id}",
            original_filename: @upload.original_filename, content_type: @upload.declared_content_type,
            byte_size: @upload.declared_byte_size, uploaded_by_staff_user: current_staff_user
          ))
          return render_rights_required if asset.clearance_change? && !can_clear_rights?
          return render_media_validation_error(asset) unless asset.valid?

          ActiveRecord::Base.transaction do
            asset.save!
            @upload.update!(status: "processing", media_asset: asset, consumed_at: Time.current)
            AuditLog.record!(actor: current_staff_user, action: "media_asset.uploaded", target_type: "MediaAsset",
                             target_id: asset.id, metadata: classification_metadata(asset).merge(slot: @upload.slot),
                             request_id: request.request_id)
          end
          MediaProcessingJob.perform_later(@upload.id)
          render_accepted(asset)
        end

        # The answers are checked now (rights, slot guard) so staff hear about a problem before the
        # file is processed; the job applies them together with the new file.
        def finalize_replace
          asset = @upload.media_asset
          answers = classification_params
          asset.assign_attributes(answers)
          return render_rights_required if asset.clearance_change? && !can_clear_rights?
          return render_media_validation_error(asset) unless asset.valid?

          changed = asset.changed
          asset.restore_attributes
          ActiveRecord::Base.transaction do
            @upload.update!(status: "processing", consumed_at: Time.current, pending_attributes: answers.to_h.slice(*changed))
            AuditLog.record!(actor: current_staff_user, action: "media_asset.replace_started", target_type: "MediaAsset",
                             target_id: asset.id, metadata: { media_upload_id: @upload.public_id, updated_fields: changed.sort },
                             request_id: request.request_id)
          end
          MediaProcessingJob.perform_later(@upload.id)
          render_accepted(asset)
        end

        def render_accepted(asset)
          render json: { media_upload: @upload.payload, media_asset: asset.admin_payload }, status: :accepted
        end

        def authorize_upload!(purpose, target)
          if purpose == "replace"
            if !current_ability.can?("media.assets", :manage)
              render_permission_denied("Only people who manage the media library can replace a photo.")
            elsif target.nil?
              render_plain_error(:not_found, "media_asset_not_found", "That photo doesn't exist.")
            elsif target.status != "ready"
              render_plain_error(:unprocessable_content, "media_asset_not_ready", "Only a finished photo that isn't archived can be replaced.")
            end
            return !performed?
          end

          slot = (@upload&.slot || params[:slot]).presence
          branch_id = @upload ? @upload.branch_id : params[:branch_id]
          return true if current_ability.can?("media.assets", :manage)
          if slot.nil?
            render_permission_denied("Choose where the photo goes, or ask someone who manages the media library.")
            return false
          end
          unless MediaSlots.key?(slot)
            render_plain_error(:unprocessable_content, "unknown_slot", "That photo spot doesn't exist.")
            return false
          end
          return true if MediaSlots.manageable?(current_ability, slot, branch_id: branch_id)

          render_permission_denied("You can't add photos there.")
          false
        end

        def set_upload
          @upload = MediaUpload.includes(:media_asset).find_by(public_id: params[:id].to_s)
          visible = @upload && (@upload.staff_user_id == current_staff_user.id || current_ability.can?("media.assets", :view))
          render_plain_error(:not_found, "media_upload_not_found", "That upload doesn't exist.") unless visible
        end

        def render_upload_invalid(upload)
          message =
            if upload.errors.include?(:declared_content_type) then "Upload a JPG, PNG, WebP or HEIC photo."
            elsif upload.errors.include?(:declared_byte_size) then "Photos can be up to 25 MB."
            elsif upload.errors.include?(:slot) then "That photo spot doesn't exist."
            else "Something about this upload isn't right: #{upload.errors.full_messages.to_sentence}."
            end
          render_plain_error(:unprocessable_content, "invalid_upload", message)
        end

        def render_storage_unavailable
          render_plain_error(:service_unavailable, "storage_unavailable", MediaProcessingJob::STORAGE_DOWN)
        end
      end
    end
  end
end
