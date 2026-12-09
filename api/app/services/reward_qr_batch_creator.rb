# Creates a Rewards QR batch and its printable card PDF in one transaction (admin, super_admin or
# marketing only; the controller checks the role).
#
# Raw tokens live only in this call: each code row stores HMAC(token), the PDF carries the token
# inside the QR's short link and as the typed code, and the PDF goes back to the admin once. If
# the PDF can't be built, nothing is saved, so a batch never exists without its printed sheet.
class RewardQrBatchCreator
  Result = Data.define(:batch, :pdf)

  def self.call(...)
    new(...).call
  end

  def initialize(attributes:, staff_user:, short_link_base_url:, request_id: nil)
    @attributes = attributes
    @staff_user = staff_user
    @short_link_base_url = short_link_base_url.to_s.chomp("/")
    @request_id = request_id
  end

  # Raises ActiveRecord::RecordInvalid for a bad brand (including tobacco), points, count or expiry.
  def call
    ActiveRecord::Base.transaction do
      now = Time.current
      batch = RewardQrBatch.new(
        brand_id: @attributes[:brand_id],
        label: @attributes[:label],
        points_value: @attributes[:points_value],
        codes_count: @attributes[:codes_count],
        expires_at: @attributes[:expires_at],
        pdf_generated_at: now,
        created_by_staff_user: @staff_user
      )
      batch.save!

      cards = Array.new(batch.codes_count) do |index|
        token = RewardQrToken.generate
        batch.reward_qr_codes.create!(serial: index + 1, code_hmac_hash: RewardQrToken.digest(token))
        RewardQrCardPdfBuilder::Card.new(
          serial: index + 1,
          url: "#{@short_link_base_url}/s/#{token}",
          display_code: RewardQrToken.display(token)
        )
      end
      pdf = RewardQrCardPdfBuilder.build(batch: batch, brand_name: batch.brand.name, cards: cards)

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
          expires_at: batch.expires_at.utc.iso8601
        },
        request_id: @request_id
      )

      Result.new(batch: batch, pdf: pdf)
    end
  end
end
