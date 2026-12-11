require "securerandom"

# One presigned POST of an original photo to the private bucket's incoming/ prefix (slice M1).
# Finalize consumes it once: `create` turns it into a new media_assets row, `replace` swaps the
# file behind an existing one. MediaProcessingJob then reads the object, processes it and deletes
# it; the bucket's 24-hour incoming/ lifecycle rule removes anything never finalized.
#
# Two clocks (slice M-Q1): the presigned POST is good for SIGNATURE_TTL, so the file must start
# sending soon after it's signed; the answers can come up to FINALIZE_TTL later (`expires_at`),
# because the admin starts sending a photo as soon as it's chosen and staff may still be answering
# the questions, or come back to them from the upload tray. Both stay under the 24-hour rule.
class MediaUpload < ApplicationRecord
  PURPOSES = %w[create replace].freeze
  STATUSES = %w[pending processing ready refused expired].freeze
  ALLOWED_CONTENT_TYPES = %w[image/jpeg image/png image/webp image/heic image/heif].freeze
  MIN_BYTE_SIZE = 1
  MAX_BYTE_SIZE = 26_214_400 # 25 MB, enough for a full-size phone photo
  SIGNATURE_TTL = 15.minutes
  FINALIZE_TTL = 6.hours

  belongs_to :staff_user
  belongs_to :media_asset, optional: true

  validates :purpose, inclusion: { in: PURPOSES }
  validates :status, inclusion: { in: STATUSES }
  validates :slot, inclusion: { in: MediaSlots::SLOTS.keys }, allow_nil: true
  validates :incoming_object_key, presence: true, uniqueness: true, format: { with: %r{\Aincoming/[a-zA-Z0-9._-]+\z} }
  validates :original_filename, presence: true, length: { maximum: 255 }
  validates :declared_content_type, inclusion: { in: ALLOWED_CONTENT_TYPES }
  validates :declared_byte_size, numericality: { only_integer: true, greater_than_or_equal_to: MIN_BYTE_SIZE,
                                                 less_than_or_equal_to: MAX_BYTE_SIZE }
  validates :expires_at, presence: true
  validates :media_asset, presence: true, if: -> { purpose == "replace" }

  def self.build_for(staff_user:, purpose:, original_filename:, declared_content_type:, declared_byte_size:, **attrs)
    new(
      staff_user: staff_user,
      purpose: purpose,
      original_filename: sanitize_filename(original_filename),
      declared_content_type: declared_content_type.to_s.strip.downcase,
      declared_byte_size: declared_byte_size,
      incoming_object_key: "incoming/media-#{SecureRandom.uuid}",
      expires_at: FINALIZE_TTL.from_now,
      **attrs
    )
  end

  def self.sanitize_filename(raw)
    name = raw.to_s.split(%r{[/\\]}).last.to_s.encode("UTF-8", invalid: :replace, undef: :replace, replace: "")
    name = name.gsub(/[\x00-\x1F\x7F]/, "").strip
    name.empty? ? "photo" : name.slice(0, 255)
  end

  def to_param
    public_id
  end

  def replace?
    purpose == "replace"
  end

  def expired?(at: Time.current)
    expires_at <= at
  end

  def finalizable?(at: Time.current)
    status == "pending" && consumed_at.nil? && !expired?(at: at)
  end

  def payload
    {
      id: public_id,
      purpose: purpose,
      slot: slot,
      status: status,
      refusal_reason: refusal_reason,
      media_asset_id: media_asset_id,
      expires_at: expires_at.iso8601
    }
  end
end
