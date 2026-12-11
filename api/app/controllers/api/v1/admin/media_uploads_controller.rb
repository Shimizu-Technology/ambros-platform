module Api
  module V1
    module Admin
      # Staff photo uploads (slice M1), in three calls:
      #   POST /admin/media_uploads                one presigned POST of the original to the private
      #                                            bucket's incoming/ prefix (never publicly readable);
      #   POST /admin/media_uploads/:id/finalize   alt text and the classification answers; creates the
      #                                            photo as `processing` (or starts a replacement) and
      #                                            queues MediaProcessingJob. The uploader's alone;
      #   GET  /admin/media_uploads/:id            the status poll;
      #   GET  /admin/media_uploads?ids=a,b,c      (slice M-Q1) the upload tray's poll: the status of
      #                                            up to BATCH_LIMIT of this person's own uploads in
      #                                            one request, so a 20-photo batch asks once a tick;
      #   POST /admin/media_uploads/check          (slice M-Q0) would these answers fit this slot? The
      #                                            upload form asks while staff answer, before any
      #                                            file is sent. Finalize runs the same check and
      #                                            refuses a conflict unless staff chose to keep the
      #                                            photo in Photos only (`keep_in_photos`).
      #
      # Who may upload (option (a)): anyone who manages a section with a photo slot, into that slot
      # (`slot`, plus `branch_id` for island slots), or anyone who manages the media library, with or
      # without a slot. Replacing a photo is library management (media.assets manage). Marking a
      # photo cleared for the live site, or replacing the file of one that is, also needs media.rights.
      class MediaUploadsController < BaseController
        include MediaAccess

        REPLACE_RIGHTS_MESSAGE =
          "Only the Owner or a marketing lead can replace a photo that's cleared for the live site, because " \
          "the new file needs their check too. Mark it as not cleared yet first, or ask them to replace it.".freeze

        # The most uploads one batch status request answers for (the tray polls in pages of this).
        BATCH_LIMIT = 50
        UUID_FORMAT = /\A\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/

        before_action :set_upload, only: %i[show]
        before_action :set_own_upload, only: %i[finalize]

        def create
          purpose = params[:purpose].to_s.presence || "create"
          unless MediaUpload::PURPOSES.include?(purpose)
            return render_plain_error(:unprocessable_content, "invalid_purpose", "Choose whether this is a new photo or a replacement.")
          end

          target = purpose == "replace" ? MediaAsset.find_by(id: params[:media_asset_id]) : nil
          return unless authorize_upload!(purpose, target)
          if purpose == "replace" && target.cleared_for_live? && !can_clear_rights?
            return render_plain_error(:forbidden, "media_rights_required", REPLACE_RIGHTS_MESSAGE)
          end
          # Fail before anyone uploads a file the job could never publish.
          return render_storage_unavailable unless PublicMediaStorage.configured?

          upload = MediaUpload.build_for(
            staff_user: current_staff_user, purpose: purpose, media_asset: target,
            original_filename: params[:filename], declared_content_type: params[:content_type],
            declared_byte_size: params[:byte_size].to_s.match?(/\A\d+\z/) ? params[:byte_size].to_i : nil,
            slot: params[:slot].presence, branch_id: StaffAbility.strict_id(params[:branch_id]),
            brand_id: StaffAbility.strict_id(params[:brand_id]),
            brand_category_id: StaffAbility.strict_id(params[:brand_category_id])
          )
          return render_upload_invalid(upload) unless upload.valid?

          presigned = PrivateDocumentStorage.presign_post(
            key: upload.incoming_object_key, content_type: upload.declared_content_type,
            min_bytes: MediaUpload::MIN_BYTE_SIZE, max_bytes: upload.declared_byte_size,
            expires_in: MediaUpload::SIGNATURE_TTL.to_i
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

        # Only the person's own uploads: an id that isn't theirs (or doesn't exist) is left out of
        # the answer, never reported, so the list can't be used to probe someone else's uploads.
        def index
          ids = params[:ids].to_s.split(",").map(&:strip).reject(&:empty?).uniq
          if ids.empty? || ids.size > BATCH_LIMIT
            return render_plain_error(:unprocessable_content, "invalid_ids",
                                      "Ask about between 1 and #{BATCH_LIMIT} uploads at a time.")
          end

          ids = ids.grep(UUID_FORMAT)
          uploads = MediaUpload.includes(:media_asset).where(staff_user_id: current_staff_user.id, public_id: ids)
          render json: {
            media_uploads: uploads.map { |upload| { media_upload: upload.payload, media_asset: upload.media_asset&.admin_payload } }
          }
        end

        # The same permission check as starting an upload into this slot; nothing is saved.
        def check
          return unless authorize_upload!("create", nil)

          slot_key = params[:slot].to_s
          return render_plain_error(:unprocessable_content, "unknown_slot", "That photo spot doesn't exist.") unless MediaSlots.key?(slot_key)

          # A brand not chosen yet is checked against the rules every brand shares (answer_conflicts).
          brand = MediaSlots.fetch(slot_key).target == :brand ? slot_brand(params[:brand_id], params[:brand_category_id]) : nil
          render json: { slot: slot_key, conflicts: MediaSlots.answer_conflicts(slot_key, classification_params.to_h, brand: brand) }
        end

        def finalize
          return unless authorize_upload!(@upload.purpose, @upload.media_asset)
          return render_not_pending unless @upload.finalizable?

          stored = PrivateDocumentStorage.head_object(key: @upload.incoming_object_key)
          return render_plain_error(:unprocessable_content, "upload_missing", MediaProcessingJob::MISSING_FILE) if stored.nil?
          if stored[:content_length] > MediaUpload::MAX_BYTE_SIZE
            return render_plain_error(:unprocessable_content, "upload_too_large", MediaImageProcessor::MESSAGES.fetch("too_large_file"))
          end

          @upload.replace? ? finalize_replace : finalize_create
        rescue MediaUploadFinalizer::NotPending
          render_not_pending
        rescue MediaUploadFinalizer::NotReplaceable
          render_plain_error(:unprocessable_content, "media_asset_not_ready", "Only a finished photo that isn't archived can be replaced.")
        rescue MediaUploadFinalizer::ReplaceInProgress
          render_plain_error(:conflict, "replace_in_progress",
                             "This photo is already being replaced. Wait for that one, then try again.")
        rescue MediaUploadFinalizer::RightsRequired => e
          render_plain_error(:forbidden, "media_rights_required", e.message)
        rescue ActiveRecord::RecordInvalid => e
          render_media_validation_error(e.record)
        rescue PrivateDocumentStorage::Error
          render_storage_unavailable
        end

        private

        def finalize_create
          answers = classification_params.to_h
          # "Supplier photo, approved" at upload (slice M-Rights): the approval is recorded with the photo.
          approving = supplier_approval_requested?
          if approving
            answers.merge!(needs_supplier_clearance: false, license_status: "licensed", supplier_approved_at: Time.current,
                           supplier_approved_by_staff_user_id: current_staff_user.id,
                           supplier_approval_note: supplier_approval_note)
          end
          if MediaAsset.new(answers).clearance_change? && !can_clear_rights?
            return render_rights_required
          end
          # A photo that only waits for approval may still go on a record that stays hidden (`hold`).
          conflicts = MediaSlots.blocking_conflicts(slot_conflicts(answers))
          return render_slot_conflict(conflicts) if conflicts.any? && !keep_in_photos?

          asset = MediaUploadFinalizer.create!(upload: @upload, staff_user: current_staff_user,
                                               attributes: answers, request_id: request.request_id)
          if approving
            AuditLog.record!(actor: current_staff_user, action: "media_asset.supplier_approved", target_type: "MediaAsset",
                             target_id: asset.id, metadata: { with_note: asset.supplier_approval_note.present? },
                             request_id: request.request_id)
          end
          render_accepted(asset)
        end

        # The answers are checked now (rights, slot guard) so staff hear about a problem before the
        # file is processed; the job applies them together with the new file.
        def finalize_replace
          asset = MediaUploadFinalizer.replace!(
            upload: @upload, staff_user: current_staff_user, attributes: classification_params,
            can_clear_rights: can_clear_rights?, request_id: request.request_id,
            rights_messages: { clearance: MediaAccess::RIGHTS_REQUIRED_MESSAGE, replace: REPLACE_RIGHTS_MESSAGE }
          )
          render_accepted(asset)
        end

        # The slot this upload was presigned for, checked against the answers it's finalized with,
        # so a photo meant for a spot it can't fill is never created or processed by accident. The
        # brand and the kind staff were giving it (a brand being created, or one whose kind is being
        # changed) are both pinned when the upload starts and read the same way as the picker and
        # the check (slot_brand), so all three agree and nothing sent at finalize can change them.
        # With neither, the rules every brand shares still apply (answer_conflicts).
        def slot_conflicts(answers)
          return [] if @upload.slot.blank?

          brand = MediaSlots.fetch(@upload.slot).target == :brand ? slot_brand(@upload.brand_id, @upload.brand_category_id) : nil
          attributes = MediaAsset.new(answers).attributes.slice(*MediaSlots::CHECKED_ATTRIBUTES)
          MediaSlots.answer_conflicts(@upload.slot, attributes, brand: brand)
        end

        def keep_in_photos?
          ActiveModel::Type::Boolean.new.cast(params[:keep_in_photos]) == true
        end

        def render_slot_conflict(conflicts)
          message = "This photo can't be used here. #{conflicts.map { |c| c[:message] }.join(' ')} " \
                    "Change the answer if it's wrong, choose a different photo, or save it to Photos only."
          details = conflicts.group_by { |c| c[:question] || "photo" }.transform_values { |list| list.map { |c| c[:message] } }
          render_plain_error(:unprocessable_content, "slot_conflict", message, conflicts: conflicts, details: details)
        end

        def render_accepted(asset)
          render json: { media_upload: @upload.payload, media_asset: asset.admin_payload }, status: :accepted
        end

        def render_not_pending
          message =
            if @upload.reload.status == "pending" && @upload.expired?
              "This upload took too long and expired. Upload the photo again."
            else
              "This upload was already finished."
            end
          render_plain_error(:unprocessable_content, "upload_not_pending", message)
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

          # An upload keeps the slot it was presigned for; only a new one reads it from the request.
          slot = (@upload ? @upload.slot : params[:slot]).presence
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
            elsif upload.errors.include?(:slot) then "That photo spot doesn't exist."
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
