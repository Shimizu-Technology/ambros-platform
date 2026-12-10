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

        before_action :set_upload, only: %i[show finalize]

        def create
          return unless authorize_upload!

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
          unless @upload.finalizable?
            message = @upload.expired? && @upload.status == "pending" ? "This upload took too long and expired. Upload the photo again." : "This upload was already finished."
            return render_plain_error(:unprocessable_content, "upload_not_pending", message)
          end
          return unless authorize_upload!

          stored = PrivateDocumentStorage.head_object(key: @upload.incoming_object_key)
          return render_plain_error(:unprocessable_content, "upload_missing", MediaProcessingJob::MISSING_FILE) if stored.nil?
          if stored[:content_length] > MediaUpload::MAX_BYTE_SIZE
            return render_plain_error(:unprocessable_content, "upload_too_large", MediaImageProcessor::MESSAGES.fetch("too_large_file"))
          end

          finalize_create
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
          return render_media_validation_error(asset) unless asset.valid?

          ActiveRecord::Base.transaction do
            asset.save!
            @upload.update!(status: "processing", media_asset: asset, consumed_at: Time.current)
            AuditLog.record!(actor: current_staff_user, action: "media_asset.uploaded", target_type: "MediaAsset",
                             target_id: asset.id, metadata: classification_metadata(asset),
                             request_id: request.request_id)
          end
          MediaProcessingJob.perform_later(@upload.id)
          render_accepted(asset)
        end

        def render_accepted(asset)
          render json: { media_upload: @upload.payload, media_asset: asset.admin_payload }, status: :accepted
        end

        def authorize_upload!
          return true if current_ability.can?("media.assets", :manage)

          render_permission_denied("Only people who manage the media library can add photos.")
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
