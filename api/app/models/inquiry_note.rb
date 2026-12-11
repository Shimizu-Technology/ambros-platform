# One staff note on an inquiry (slice I1). Notes are append-only: a note is never edited, replaced
# or deleted on its own, so two people adding notes at the same time both keep theirs. The
# database enforces it too (protect_inquiry_notes): no UPDATE except nulling the author when that
# staff member is deleted, and no DELETE or TRUNCATE except with the inquiry itself (the retention
# and preview purges delete inquiries, and their notes go with them).
#
# source "imported" is the inquiry's old single notes box, moved here by the migration.
class InquiryNote < ApplicationRecord
  SOURCES = %w[staff imported legacy_tab].freeze
  MAX_LENGTH = 4000

  encrypts :body

  belongs_to :inquiry
  belongs_to :author_staff_user, class_name: "StaffUser", optional: true

  before_validation { self.body = body.to_s.strip }
  before_destroy { raise ActiveRecord::ReadOnlyRecord, "Inquiry notes can't be deleted on their own" }

  validates :body, presence: { message: "can't be empty" }, length: { maximum: MAX_LENGTH }
  validates :source, inclusion: { in: SOURCES }

  scope :timeline, -> { order(:created_at, :id) }

  def readonly?
    persisted? || super
  end

  def admin_payload
    {
      id: id,
      body: body,
      source: source,
      author_staff_user_id: author_staff_user_id,
      author_name: author_staff_user&.full_name,
      created_at: created_at.iso8601
    }
  end
end
