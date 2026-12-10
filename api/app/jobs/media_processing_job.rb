require "securerandom"

# Processes one finalized upload on the Solid Queue worker (slice M1): reads the original from the
# private bucket's incoming/ prefix, runs MediaImageProcessor (libvips), writes the WebP sizes to
# the public bucket and marks the photo ready, or refused with a plain reason. The original is
# deleted either way.
#
# The processing row becomes ready with its new keys. (Replacing the file behind an existing photo
# arrives with the complete attachment guard in slice M1c.)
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
    publish!(upload, result, keys)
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
      asset&.update!(status: "refused", refusal_reason: message)
      AuditLog.record!(
        actor: nil, actor_role: "system",
        action: "media_asset.upload_refused",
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

  def delete_incoming(upload)
    PrivateDocumentStorage.delete_object(key: upload.incoming_object_key)
  rescue PrivateDocumentStorage::Error => e
    # The 24-hour incoming/ lifecycle rule removes it anyway.
    Rails.logger.warn("[MediaProcessingJob] Could not delete incoming object: #{e.class}")
  end
end
