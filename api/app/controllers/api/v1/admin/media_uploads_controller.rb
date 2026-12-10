module Api
  module V1
    module Admin
      # Staff photo uploads (slice M1), in three calls:
      #   POST /admin/media_uploads                one presigned POST of the original to the private
      #                                            bucket's incoming/ prefix (never publicly readable);
      #   POST /admin/media_uploads/:id/finalize   alt text and the classification answers; creates the
      #                                            photo as `processing` and queues MediaProcessingJob;
      #   GET  /admin/media_uploads/:id            the status poll.
      #
      # Uploading needs media.assets manage. Slice M1c opens uploads to anyone who manages a section
      # with a photo slot, adds replacing a file, and the media.rights rule for clearing photos.
      class MediaUploadsController < BaseController
        include MediaAccess

        before_action :set_upload, only: %i[show]
        before_action :set_own_upload, only: %i[finalize]

        def create
          return unless authorize_upload!
          # Fail before anyone uploads a file the job could never publish.
          return render_storage_unavailable unless PublicMediaStorage.configured?

          upload = MediaUpload.build_for(
            staff_user: current_staff_user, purpose: "create",
            original_filename: params[:filename], declared_content_type: params[:content_type],
            declared_byte_size: params[:byte_size].to_s.match?(/\A\d+\z/) ? params[:byte_size].to_i : nil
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
                             metadata: { purpose: upload.purpose, declared_content_type: upload.declared_content_type,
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
          return unless authorize_upload!
          return render_not_pending unless @upload.finalizable?

          stored = PrivateDocumentStorage.head_object(key: @upload.incoming_object_key)
          return render_plain_error(:unprocessable_content, "upload_missing", MediaProcessingJob::MISSING_FILE) if stored.nil?
          if stored[:content_length] > MediaUpload::MAX_BYTE_SIZE
            return render_plain_error(:unprocessable_content, "upload_too_large", MediaImageProcessor::MESSAGES.fetch("too_large_file"))
          end

          asset = MediaUploadFinalizer.create!(upload: @upload, staff_user: current_staff_user,
                                               attributes: classification_params, request_id: request.request_id)
          render_accepted(asset)
        rescue MediaUploadFinalizer::NotPending
          render_not_pending
        rescue ActiveRecord::RecordInvalid => e
          render_media_validation_error(e.record)
        rescue PrivateDocumentStorage::Error
          render_storage_unavailable
        end

        private

        def render_not_pending
          message =
            if @upload.reload.status == "pending" && @upload.expired?
              "This upload took too long and expired. Upload the photo again."
            else
              "This upload was already finished."
            end
          render_plain_error(:unprocessable_content, "upload_not_pending", message)
        end

        def render_accepted(asset)
          render json: { media_upload: @upload.payload, media_asset: asset.admin_payload }, status: :accepted
        end

        def authorize_upload!
          return true if current_ability.can?("media.assets", :manage)

          render_permission_denied("Only people who manage the media library can add photos.")
          false
        end

        # The status poll: the uploader, or anyone who can see the media library.
        def set_upload
          @upload = MediaUpload.includes(:media_asset).find_by(public_id: params[:id].to_s)
          visible = @upload && (@upload.staff_user_id == current_staff_user.id || current_ability.can?("media.assets", :view))
          render_upload_not_found unless visible
        end

        # Finalizing is the uploader's alone: another manager can't attach answers to someone
        # else's file.
        def set_own_upload
          @upload = MediaUpload.includes(:media_asset).find_by(public_id: params[:id].to_s)
          render_upload_not_found unless @upload && @upload.staff_user_id == current_staff_user.id
        end

        def render_upload_not_found
          render_plain_error(:not_found, "media_upload_not_found", "That upload doesn't exist.")
        end

        def render_upload_invalid(upload)
          size = upload.declared_byte_size
          message =
            if upload.errors.include?(:declared_content_type) then "Upload a JPG, PNG, WebP or HEIC photo."
            elsif size.nil? || size < MediaUpload::MIN_BYTE_SIZE then "This file is empty. Choose the photo again."
            elsif upload.errors.include?(:declared_byte_size) then "Photos can be up to 25 MB."
            else "Something about this upload isn't right. Choose the photo again."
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
