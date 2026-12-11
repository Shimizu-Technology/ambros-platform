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

  VerifiedUpload = Struct.new(:pending_upload, :verification, :etag, keyword_init: true)

  def self.normalize_tokens(single_token:, token_list:)
    tokens = []
    tokens << single_token if single_token.present?

    if token_list.is_a?(Array)
      tokens.concat(token_list)
    elsif token_list.present?
      raise AttachmentError.new("invalid_upload_tokens", "Attached files must be submitted as a list. Please attach your file again.")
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
        "The same file was attached more than once. Please remove duplicate files and try again."
      )
    end

    cleaned
  end

  # Locks run parent before child, the same order as a job delete (the job's row, then its
  # pending uploads): a FOR KEY SHARE on the job first, so a delete either finishes before this
  # (and the job is gone: job_not_open) or waits for the application and then refuses.
  #
  # allowed_content_types narrows what may be attached (a paper scan: PDF or photo, slice C5).
  # A block runs inside the same transaction once the application and its documents are saved (it
  # gets the documents), so its writes (an audit) commit or roll back with them, and a failure in
  # it deletes the copied files too. Storage reads happen before the transaction opens.
  def self.save_with_documents!(application:, job:, raw_tokens:, allowed_content_types: nil)
    if raw_tokens.empty?
      ActiveRecord::Base.transaction do
        lock_job_for_submit!(job)
        application.save!
        yield [] if block_given?
      end
      return []
    end

    verified_uploads = verify_all_pending_uploads!(raw_tokens: raw_tokens, job: job,
                                                   allowed_content_types: allowed_content_types)
    copied_keys = []
    incoming_keys_to_clean = []
    created_documents = []
    modified_pending_upload = nil

    begin
      ActiveRecord::Base.transaction do
        lock_job_for_submit!(job)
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

          begin
            PrivateDocumentStorage.copy_object(
              source_key: locked.incoming_object_key,
              destination_key: destination_key,
              content_type: verification.content_type,
              if_match: item.etag
            )
          rescue PrivateDocumentStorage::PreconditionFailedError
            modified_pending_upload = item.pending_upload
            raise
          end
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

        yield created_documents if block_given?
      end
    rescue PrivateDocumentStorage::PreconditionFailedError
      copied_keys.each do |dest_key|
        safe_delete_object(dest_key)
      end
      if modified_pending_upload
        modified_pending_upload.reload
        reject_upload!(modified_pending_upload)
      end
      raise AttachmentError.new(
        "upload_modified",
        "Your attached file changed before submission finished. Please attach it again."
      )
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

  def self.lock_job_for_submit!(job)
    return if JobPosting.where(id: job.id).lock("FOR KEY SHARE").pluck(:id).any?

    raise AttachmentError.new("job_not_open", "This job is no longer accepting applications.")
  end

  def self.verify_all_pending_uploads!(raw_tokens:, job:, allowed_content_types: nil)
    raw_tokens.map do |raw_token|
      pending = PendingUpload.find_by_raw_token(raw_token)
      validate_claimable!(pending, job: job)
      if allowed_content_types && !allowed_content_types.include?(pending.declared_content_type)
        raise AttachmentError.new("file_type_not_allowed", "This kind of file can't be attached here.")
      end

      head = PrivateDocumentStorage.head_object(key: pending.incoming_object_key)
      if head.nil?
        raise AttachmentError.new(
          "upload_missing",
          "Your attached file could not be found. Please attach it again before submitting."
        )
      end

      if head[:content_length] < PrivateDocumentStorage::MIN_BYTE_SIZE ||
         head[:content_length] > PrivateDocumentStorage::MAX_BYTE_SIZE
        reject_upload!(pending)
        raise AttachmentError.new(
          "invalid_file_size",
          "Attached file must be between 1 byte and 10 MB."
        )
      end

      object = PrivateDocumentStorage.get_object(
        key: pending.incoming_object_key,
        max_bytes: PrivateDocumentStorage::MAX_BYTE_SIZE
      )
      if object.nil?
        raise AttachmentError.new(
          "upload_missing",
          "Your attached file could not be found. Please attach it again before submitting."
        )
      end

      verification = ApplicantDocumentVerifier.verify_bytes(
        bytes: object[:bytes],
        filename: pending.original_filename,
        declared_content_type: pending.declared_content_type
      )
      unless verification.valid?
        reject_upload!(pending)
        raise AttachmentError.new(verification.error_code, verification.error_message)
      end
      if allowed_content_types && !allowed_content_types.include?(verification.content_type)
        raise AttachmentError.new("file_type_not_allowed", "This kind of file can't be attached here.")
      end

      VerifiedUpload.new(
        pending_upload: pending,
        verification: verification,
        etag: object[:etag].presence || head[:etag]
      )
    rescue PrivateDocumentStorage::ObjectTooLargeError
      reject_upload!(pending) if pending
      raise AttachmentError.new("invalid_file_size", "Attached file must be between 1 byte and 10 MB.")
    end
  end

  def self.validate_claimable!(pending, job:)
    if pending.nil?
      raise AttachmentError.new(
        "invalid_upload_token",
        "Your attached file expired or was already used. Please attach it again."
      )
    end

    if pending.job_posting_id != job.id
      raise AttachmentError.new(
        "upload_token_job_mismatch",
        "Your attached file does not match this job posting. Please attach it again."
      )
    end

    if pending.status != "pending"
      raise AttachmentError.new(
        "upload_token_replayed",
        "Your attached file expired or was already used. Please attach it again."
      )
    end

    if pending.expired?
      expire_upload!(pending)
      raise AttachmentError.new(
        "upload_token_expired",
        "Your attached file expired before submission. Please attach it again."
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
