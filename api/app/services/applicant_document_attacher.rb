require "securerandom"

class ApplicantDocumentAttacher
  MAX_DOCUMENTS_PER_APPLICATION = 3

  class AttachmentError < StandardError
    attr_reader :code

    def initialize(code, message)
      super(message)
      @code = code
    end
  end

  VerifiedUpload = Struct.new(:pending_upload, :verification, keyword_init: true)

  def self.normalize_tokens(single_token:, token_list:)
    tokens = []
    tokens << single_token if single_token.present?

    if token_list.is_a?(Array)
      tokens.concat(token_list)
    elsif token_list.present?
      raise AttachmentError.new("invalid_upload_tokens", "Uploaded document tokens must be provided as a list.")
    end

    cleaned = tokens.map { |t| t.to_s.strip }.reject(&:empty?)
    if cleaned.length > MAX_DOCUMENTS_PER_APPLICATION
      raise AttachmentError.new(
        "too_many_documents",
        "You can attach up to #{MAX_DOCUMENTS_PER_APPLICATION} documents per application."
      )
    end

    if cleaned.uniq.length != cleaned.length
      raise AttachmentError.new(
        "duplicate_upload_token",
        "Duplicate document upload token submitted. Please remove duplicate files and try again."
      )
    end

    cleaned
  end

  def self.save_with_documents!(application:, job:, raw_tokens:)
    if raw_tokens.empty?
      application.save!
      return []
    end

    verified_uploads = verify_all_pending_uploads!(raw_tokens: raw_tokens, job: job)
    copied_keys = []
    incoming_keys_to_clean = []
    created_documents = []

    begin
      ActiveRecord::Base.transaction do
        pending_ids = verified_uploads.map { |item| item.pending_upload.id }.sort
        locked_by_id = PendingUpload.where(id: pending_ids)
                                    .order(:id)
                                    .lock("FOR UPDATE")
                                    .index_by(&:id)

        verified_uploads.each do |item|
          locked = locked_by_id[item.pending_upload.id]
          validate_claimable!(locked, job: job)
        end

        application.save!

        verified_uploads.each do |item|
          locked = locked_by_id.fetch(item.pending_upload.id)
          verification = item.verification
          destination_key = "resumes/#{application.id}/#{SecureRandom.uuid}.#{verification.extension}"

          PrivateDocumentStorage.copy_object(
            source_key: locked.incoming_object_key,
            destination_key: destination_key,
            content_type: verification.content_type
          )
          copied_keys << destination_key

          document = JobApplicationDocument.create!(
            job_application: application,
            branch: job.branch,
            storage_key: destination_key,
            original_filename: locked.original_filename,
            content_type: verification.content_type,
            byte_size: verification.byte_size,
            sha256_checksum: verification.sha256_checksum,
            verified_magic_bytes_at: Time.current
          )
          created_documents << document

          locked.update!(
            status: "consumed",
            consumed_at: Time.current,
            consumed_by_job_application: application
          )
          incoming_keys_to_clean << locked.incoming_object_key
        end
      end
    rescue StandardError
      copied_keys.each do |dest_key|
        safe_delete_object(dest_key)
      end
      raise
    end

    incoming_keys_to_clean.each do |incoming_key|
      safe_delete_object(incoming_key)
    end

    created_documents
  end

  def self.verify_all_pending_uploads!(raw_tokens:, job:)
    raw_tokens.map do |raw_token|
      pending = PendingUpload.find_by_raw_token(raw_token)
      validate_claimable!(pending, job: job)

      head = PrivateDocumentStorage.head_object(key: pending.incoming_object_key)
      if head.nil?
        raise AttachmentError.new(
          "upload_missing",
          "Your uploaded document could not be found. Please upload the file again before submitting."
        )
      end

      if head[:content_length] < PrivateDocumentStorage::MIN_BYTE_SIZE ||
         head[:content_length] > PrivateDocumentStorage::MAX_BYTE_SIZE
        reject_upload!(pending)
        raise AttachmentError.new(
          "invalid_file_size",
          "Uploaded file must be between 1 byte and 10 MB."
        )
      end

      bytes = PrivateDocumentStorage.get_object_bytes(
        key: pending.incoming_object_key,
        max_bytes: PrivateDocumentStorage::MAX_BYTE_SIZE
      )
      if bytes.nil?
        raise AttachmentError.new(
          "upload_missing",
          "Your uploaded document could not be found. Please upload the file again before submitting."
        )
      end

      verification = ApplicantDocumentVerifier.verify_bytes(
        bytes: bytes,
        filename: pending.original_filename,
        declared_content_type: pending.declared_content_type
      )
      unless verification.valid?
        reject_upload!(pending)
        raise AttachmentError.new(verification.error_code, verification.error_message)
      end

      VerifiedUpload.new(pending_upload: pending, verification: verification)
    rescue PrivateDocumentStorage::ObjectTooLargeError
      reject_upload!(pending) if pending
      raise AttachmentError.new("invalid_file_size", "Uploaded file must be between 1 byte and 10 MB.")
    end
  end

  def self.validate_claimable!(pending, job:)
    if pending.nil?
      raise AttachmentError.new(
        "invalid_upload_token",
        "The attached document token is invalid, expired, or has already been used."
      )
    end

    if pending.job_posting_id != job.id
      raise AttachmentError.new(
        "upload_token_job_mismatch",
        "The attached document token does not belong to this job posting. Please re-upload your file."
      )
    end

    if pending.status != "pending"
      raise AttachmentError.new(
        "upload_token_replayed",
        "This uploaded document has already been submitted or rejected. Please upload the file again."
      )
    end

    if pending.expired?
      expire_upload!(pending)
      raise AttachmentError.new(
        "upload_token_expired",
        "Your uploaded document expired before submission. Please upload the file again."
      )
    end
  end

  def self.reject_upload!(pending)
    safe_delete_object(pending.incoming_object_key)
    pending.update!(status: "rejected") if pending.status == "pending"
  end

  def self.expire_upload!(pending)
    safe_delete_object(pending.incoming_object_key)
    pending.update!(status: "expired") if pending.status == "pending"
  end

  def self.safe_delete_object(key)
    PrivateDocumentStorage.delete_object(key: key)
  rescue StandardError => e
    Rails.logger.warn("[ApplicantDocumentAttacher] Failed to delete object #{key}: #{e.class}")
  end
end
