require "securerandom"

# Processes one finalized upload on the Solid Queue worker (slice M1): reads the original from the
# private bucket's incoming/ prefix, runs MediaImageProcessor (libvips), writes the WebP sizes to
# the public bucket and marks the photo ready, or refused with a plain reason. The original is
# deleted either way.
#
# - create: the processing row becomes ready with its new keys.
# - replace: the ready row keeps serving its old file until the new one is processed, then swaps
#   keys (and any answers staff changed) in one save, so the attachment guard re-checks every slot
#   that uses it. If the guard refuses, the new files are deleted and nothing changes. The old
#   files move under replaced/ (expired by the bucket lifecycle after 30 days).
#
# Storage outages retry three times, then refuse; a bad file refuses at once.
class MediaProcessingJob < ApplicationJob
  queue_as :default
  self.log_arguments = false

  STORAGE_ERRORS = [ PrivateDocumentStorage::StorageUnavailableError, PublicMediaStorage::StorageUnavailableError ].freeze
  MISSING_FILE = "We didn't receive the file. Try uploading it again.".freeze
  STORAGE_DOWN = "We couldn't reach photo storage. Try uploading it again in a few minutes.".freeze

  retry_on(*STORAGE_ERRORS, wait: 30.seconds, attempts: 3) do |job, _error|
    upload = MediaUpload.find_by(id: job.arguments.first)
    job.refuse!(upload, "storage_unavailable", STORAGE_DOWN) if upload&.status == "processing"
  end

  def perform(media_upload_id)
    upload = MediaUpload.includes(:media_asset, :staff_user).find_by(id: media_upload_id)
    return if upload.nil? || upload.status != "processing" || upload.media_asset.nil?

    object = PrivateDocumentStorage.get_object(key: upload.incoming_object_key, max_bytes: MediaUpload::MAX_BYTE_SIZE)
    return refuse!(upload, "missing_file", MISSING_FILE) if object.nil?

    result = MediaImageProcessor.call(object[:bytes], declared_content_type: upload.declared_content_type)
    keys = write_variants(result)
    upload.replace? ? swap!(upload, result, keys) : publish!(upload, result, keys)
    delete_incoming(upload)
  rescue PrivateDocumentStorage::ObjectTooLargeError
    refuse!(upload, "too_large_file", MediaImageProcessor::MESSAGES.fetch("too_large_file"))
  rescue MediaImageProcessor::Refused => e
    refuse!(upload, e.code, e.message)
  end

  def refuse!(upload, code, message)
    asset = upload.media_asset
    ActiveRecord::Base.transaction do
      upload.update!(status: "refused", refusal_reason: message)
      asset.update!(status: "refused", refusal_reason: message) if asset && !upload.replace?
      AuditLog.record!(
        actor: nil, actor_role: "system",
        action: upload.replace? ? "media_asset.replace_refused" : "media_asset.upload_refused",
        target_type: "MediaAsset", target_id: asset&.id,
        metadata: { media_upload_id: upload.public_id, refusal_code: code }
      )
    end
    delete_incoming(upload)
  end

  private

  def write_variants(result)
    stem = "media/#{Time.current.year}/#{SecureRandom.uuid}"
    result.variants.to_h do |variant|
      key = "#{stem}-#{variant.name}.webp"
      PublicMediaStorage.put_object(key: key, body: variant.bytes, content_type: "image/webp")
      [ variant.name, key ]
    end
  end

  def file_attributes(result, keys)
    {
      object_key: keys.fetch("large"), public_url: nil, variants: keys, kind: "image", content_type: result.content_type,
      byte_size: result.byte_size, width: result.width, height: result.height,
      processed_at: Time.current, refusal_reason: nil
    }
  end

  def publish!(upload, result, keys)
    asset = upload.media_asset
    ActiveRecord::Base.transaction do
      asset.update!(file_attributes(result, keys).merge(status: "ready"))
      upload.update!(status: "ready")
      AuditLog.record!(actor: nil, actor_role: "system", action: "media_asset.ready",
                       target_type: "MediaAsset", target_id: asset.id,
                       metadata: { media_upload_id: upload.public_id, width: result.width, height: result.height })
    end
  end

  def swap!(upload, result, keys)
    asset = upload.media_asset
    old_keys = asset.variants.is_a?(Hash) && asset.variants.any? ? asset.variants.values : [ asset.object_key ]
    asset.assign_attributes(upload.pending_attributes.slice(*MediaAsset::CLASSIFICATION_ATTRIBUTES))
    asset.assign_attributes(file_attributes(result, keys).merge(replaced_at: Time.current))

    unless asset.valid?
      keys.each_value { |key| PublicMediaStorage.delete_object(key: key) }
      asset.restore_attributes
      return refuse!(upload, "slot_rules", asset.errors.map(&:message).uniq.join(" "))
    end

    ActiveRecord::Base.transaction do
      asset.save!
      upload.update!(status: "ready")
      AuditLog.record!(actor: nil, actor_role: "system", action: "media_asset.replaced",
                       target_type: "MediaAsset", target_id: asset.id,
                       metadata: { media_upload_id: upload.public_id, updated_fields: upload.pending_attributes.keys.sort })
    end
    # Only after the new keys are committed: pages keep the old URLs until they rebuild.
    old_keys.compact.uniq.each { |key| PublicMediaStorage.move_to_replaced(key) }
  end

  def delete_incoming(upload)
    PrivateDocumentStorage.delete_object(key: upload.incoming_object_key)
  rescue PrivateDocumentStorage::Error => e
    # The 24-hour incoming/ lifecycle rule removes it anyway.
    Rails.logger.warn("[MediaProcessingJob] Could not delete incoming object: #{e.class}")
  end
end
