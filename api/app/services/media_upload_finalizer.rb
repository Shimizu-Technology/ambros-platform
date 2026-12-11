# Finalizes one upload exactly once (slice M1). The upload row is locked FOR UPDATE and re-checked
# inside the lock, so two finalize calls for the same upload (a double click, a retried request)
# give one photo and one job: the second waits for the lock, then sees the upload is no longer
# pending. The photo, the upload's new status, the audit entry and the job (Solid Queue lives in
# the same database) commit together or not at all.
#
# A replacement (slice M1c) also locks the photo's row, checks the answers against every place the
# photo is used, and refuses to put a new file behind a photo cleared for the live site unless the
# person holds media.rights: the new file needs the same check the old one had.
class MediaUploadFinalizer
  class NotPending < StandardError; end
  class NotReplaceable < StandardError; end
  class ReplaceInProgress < StandardError; end
  class RightsRequired < StandardError; end

  # Test seam: runs inside the lock, before the re-check (spec/concurrency).
  class_attribute :inside_lock_hook, default: nil

  def self.create!(upload:, staff_user:, attributes:, request_id: nil)
    new(upload, staff_user, request_id).create!(attributes)
  end

  def self.replace!(upload:, staff_user:, attributes:, can_clear_rights:, rights_messages:, request_id: nil, approval: nil)
    new(upload, staff_user, request_id).replace!(attributes, can_clear_rights: can_clear_rights, rights_messages: rights_messages,
                                                             approval: approval)
  end

  def initialize(upload, staff_user, request_id)
    @upload = upload
    @staff_user = staff_user
    @request_id = request_id
  end

  # Returns the new processing photo. Raises NotPending, or ActiveRecord::RecordInvalid with the
  # unsaved photo, and rolls everything back.
  def create!(attributes)
    @upload.with_lock do
      inside_lock_hook&.call(@upload)
      raise NotPending unless @upload.finalizable?

      asset = MediaAsset.new(attributes.to_h.merge(
        status: "processing", kind: "image", object_key: "processing/#{@upload.public_id}",
        original_filename: @upload.original_filename, content_type: @upload.declared_content_type,
        byte_size: @upload.declared_byte_size, uploaded_by_staff_user: @staff_user
      ))
      asset.save!
      @upload.update!(status: "processing", media_asset: asset, consumed_at: Time.current)
      AuditLog.record!(actor: @staff_user, action: "media_asset.uploaded", target_type: "MediaAsset",
                       target_id: asset.id, metadata: classification_metadata(asset).merge(slot: @upload.slot),
                       request_id: @request_id)
      asset.audit_supplier_approval_change!(actor: @staff_user, request_id: @request_id)
      MediaProcessingJob.perform_later(@upload.id)
      asset
    end
  end

  # Returns the photo (unchanged until the job swaps the file). Raises NotPending, NotReplaceable,
  # RightsRequired, or ActiveRecord::RecordInvalid with the photo, and rolls everything back.
  # approval (slice M-Rights): { note: } to record "Supplier photo, approved", :withdraw to take it
  # back, or nil. It's applied with the new file, like the answers.
  def replace!(attributes, can_clear_rights:, rights_messages:, approval: nil)
    @upload.with_lock do
      inside_lock_hook&.call(@upload)
      raise NotPending unless @upload.finalizable?

      asset = MediaAsset.lock.find(@upload.media_asset_id)
      raise NotReplaceable unless asset.ready?
      # One replacement at a time (slice M-Q1): another one still processing for this photo could
      # swap the file after this one. Checked under the photo's lock, so two finalizes can't both pass.
      raise ReplaceInProgress if MediaUpload.where(media_asset_id: asset.id, purpose: "replace", status: "processing")
                                            .where.not(id: @upload.id).exists?

      answers = attributes.to_h.stringify_keys
      asset.assign_attributes(answers)
      if approval.is_a?(Hash)
        asset.record_supplier_approval(@staff_user, approval[:note])
      elsif approval == :withdraw
        asset.forget_supplier_approval
      end
      unless can_clear_rights
        raise RightsRequired, rights_messages.fetch(:clearance) if asset.clearance_change?
        raise RightsRequired, rights_messages.fetch(:replace) if asset.cleared_for_live?
      end
      raise ActiveRecord::RecordInvalid, asset unless asset.valid?

      changed = asset.changed
      pending = changed.to_h { |name| [ name, asset.public_send(name) ] }.slice(*MediaAsset::CLASSIFICATION_ATTRIBUTES,
                                                                                 *MediaAsset::SUPPLIER_APPROVAL_ATTRIBUTES)
      asset.restore_attributes
      @upload.update!(status: "processing", consumed_at: Time.current, pending_attributes: pending)
      AuditLog.record!(actor: @staff_user, action: "media_asset.replace_started", target_type: "MediaAsset",
                       target_id: asset.id, metadata: { media_upload_id: @upload.public_id, updated_fields: changed.sort },
                       request_id: @request_id)
      MediaProcessingJob.perform_later(@upload.id)
      asset
    end
  end

  private

  def inside_lock_hook
    self.class.inside_lock_hook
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
end
