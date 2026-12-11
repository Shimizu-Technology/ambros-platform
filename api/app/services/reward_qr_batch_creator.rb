# Creates a Rewards QR batch (admin only; the controller checks `current.qr_batches: manage`) and
# queues RewardQrPrintJob, which makes its codes and its one-time card file.
#
# No token exists yet when this returns: the job generates them, stores only HMAC(token) per code,
# and puts the card file (the only copy of the raw tokens) in the private bucket. The job's
# arguments are the batch id and the short-link host, so no token ever sits in the queue table.
#
# The job is enqueued inside the batch's transaction. Solid Queue keeps its jobs in this database,
# so the batch, its audit row and its job commit together or not at all: a batch can't be left
# queued with no job, and a job never runs for a batch that rolled back.
class RewardQrBatchCreator
  Result = Data.define(:batch)

  def self.call(...)
    new(...).call
  end

  def initialize(attributes:, staff_user:, short_link_base_url:, request_id: nil)
    @attributes = attributes
    @staff_user = staff_user
    @short_link_base_url = short_link_base_url.to_s.chomp("/")
    @request_id = request_id
  end

  # Raises ActiveRecord::RecordInvalid for a bad brand (including tobacco), points, count, format,
  # note or expiry.
  def call
    ActiveRecord::Base.transaction do
      batch = RewardQrBatch.new(
        brand_id: @attributes[:brand_id],
        label: @attributes[:label],
        note: @attributes[:note],
        points_value: @attributes[:points_value],
        codes_count: @attributes[:codes_count],
        print_format: @attributes[:print_format].presence || "pdf",
        print_status: "queued",
        expires_at: @attributes[:expires_at],
        created_by_staff_user: @staff_user
      )
      batch.save!
      RewardQrPrintJob.perform_later(batch.id, @short_link_base_url)

      AuditLog.record!(
        actor: @staff_user,
        action: "reward_qr_batch.created",
        target_type: "RewardQrBatch",
        target_id: batch.id,
        metadata: {
          public_reference: batch.public_reference,
          brand_id: batch.brand_id,
          brand_slug: batch.brand.slug,
          points_value: batch.points_value,
          codes_count: batch.codes_count,
          print_format: batch.print_format,
          expires_at: batch.expires_at.utc.iso8601
        },
        request_id: @request_id
      )
      Result.new(batch: batch)
    end
  end
end
