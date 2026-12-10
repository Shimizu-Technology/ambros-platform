# Finalizes one upload exactly once (slice M1). The upload row is locked FOR UPDATE and re-checked
# inside the lock, so two finalize calls for the same upload (a double click, a retried request)
# give one photo and one job: the second waits for the lock, then sees the upload is no longer
# pending. The photo, the upload's new status, the audit entry and the job (Solid Queue lives in
# the same database) commit together or not at all.
class MediaUploadFinalizer
  class NotPending < StandardError; end

  # Test seam: runs inside the lock, before the re-check (spec/concurrency).
  class_attribute :inside_lock_hook, default: nil

  def self.create!(upload:, staff_user:, attributes:, request_id: nil)
    new(upload, staff_user, request_id).create!(attributes)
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
                       target_id: asset.id, metadata: classification_metadata(asset), request_id: @request_id)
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
