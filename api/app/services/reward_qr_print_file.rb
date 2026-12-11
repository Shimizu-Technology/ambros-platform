# The one-time card file of a Rewards QR batch, kept in the private bucket by RewardQrPrintJob
# (slice Q6).
#
# download! hands it out once: under the batch row lock it checks the file is ready (built, not yet
# downloaded, not past its 24 hours, batch not void), signs a GET link that works for
# LINK_LIFETIME, marks the batch downloaded by this staff member and writes the audit row, all in
# one transaction. A second request, or a second staff member at the same moment, sees
# "downloaded" and gets nothing. The link is signed before anything is written, so a storage
# failure changes nothing and the file can still be downloaded.
#
# purge_due! deletes files that are done with: downloaded more than LINK_LIFETIME + PURGE_GRACE ago
# (the link has stopped working), past their 24 hours without a download, or in a voided batch.
# RewardQrPrintPurgeJob runs it hourly and shortly after each download.
class RewardQrPrintFile
  LINK_LIFETIME = 2.minutes
  PURGE_GRACE = 1.minute
  CONTENT_TYPES = RewardQrPrintJob::CONTENT_TYPES

  class NotReady < StandardError
    attr_reader :code

    def initialize(code, message)
      @code = code
      super(message)
    end
  end

  Link = Data.define(:url, :filename, :content_type, :expires_in)

  def self.download!(batch:, staff_user:, request_id: nil, now: Time.current)
    ActiveRecord::Base.transaction do
      batch.lock!
      refuse_unless_ready!(batch, now)

      filename = "current-guam-qr-cards-#{batch.public_reference.downcase}.#{batch.print_format}"
      content_type = CONTENT_TYPES.fetch(batch.print_format)
      url = PrivateDocumentStorage.presign_get(key: batch.print_storage_key, filename: filename,
                                               content_type: content_type, expires_in: LINK_LIFETIME.to_i)

      batch.update!(print_status: "downloaded", print_downloaded_at: now, print_downloaded_by_staff_user: staff_user)
      AuditLog.record!(
        actor: staff_user,
        action: "reward_qr_batch.file_downloaded",
        target_type: "RewardQrBatch",
        target_id: batch.id,
        metadata: {
          public_reference: batch.public_reference,
          brand_id: batch.brand_id,
          codes_count: batch.codes_count,
          print_format: batch.print_format
        },
        request_id: request_id
      )
      Link.new(url: url, filename: filename, content_type: content_type, expires_in: LINK_LIFETIME.to_i)
    end
  end

  def self.refuse_unless_ready!(batch, now)
    raise NotReady.new("reward_qr_batch_void", "This batch was voided, so its cards can't be downloaded.") if batch.voided?

    case batch.print_status
    when "queued" then raise NotReady.new("reward_qr_file_not_ready", "The card file is still being made. Try again in a minute.")
    when "downloaded" then raise NotReady.new("reward_qr_file_already_downloaded", "The card file was already downloaded once.")
    when "failed" then raise NotReady.new("reward_qr_file_failed", "The card file couldn't be made. Void this batch and make a new one.")
    when "deleted" then raise NotReady.new("reward_qr_file_deleted", "The card file was deleted after 24 hours.")
    end
    return if batch.print_file_expires_at > now

    raise NotReady.new("reward_qr_file_deleted", "The card file was deleted after 24 hours.")
  end
  private_class_method :refuse_unless_ready!

  # Returns how many files were deleted. Each batch is re-checked under its row lock, so a download
  # that commits first is never cut short: it moves the batch to "downloaded" and its file waits
  # out the link.
  def self.purge_due!(now: Time.current)
    deleted = 0
    due_ids(now).each do |id|
      deleted += 1 if purge_one!(id, now)
    rescue PrivateDocumentStorage::Error => e
      Rails.logger.warn("[RewardQrPrintFile] could not delete the card file of batch #{id} (#{e.class})")
    end
    deleted
  end

  def self.due_ids(now)
    link_done = now - LINK_LIFETIME - PURGE_GRACE
    with_file = RewardQrBatch.where.not(print_storage_key: nil)
    with_file.where(print_status: "downloaded").where(print_downloaded_at: ..link_done)
             .or(with_file.where(print_status: "ready").where(print_file_expires_at: ..now))
             .or(with_file.where(print_status: "ready").where.not(voided_at: nil))
             .pluck(:id)
  end
  private_class_method :due_ids

  def self.purge_one!(id, now)
    ActiveRecord::Base.transaction do
      batch = RewardQrBatch.lock.find_by(id: id)
      next false if batch.nil? || batch.print_storage_key.nil? || !due?(batch, now)

      PrivateDocumentStorage.delete_object(key: batch.print_storage_key)
      batch.update!(print_storage_key: nil, print_deleted_at: now,
                    print_status: batch.print_status == "downloaded" ? "downloaded" : "deleted")
      true
    end
  end
  private_class_method :purge_one!

  def self.due?(batch, now)
    case batch.print_status
    when "downloaded" then batch.print_downloaded_at <= now - LINK_LIFETIME - PURGE_GRACE
    when "ready" then batch.voided? || batch.print_file_expires_at <= now
    else false
    end
  end
  private_class_method :due?
end
