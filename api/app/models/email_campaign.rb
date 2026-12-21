# Slice N4: one marketing email to Rewards members (a "campaign").
#
#   draft              being written; anyone with current.campaigns manage can change it
#   awaiting_approval  sent for approval; a second person with current.campaign_approvals approves
#                      it or sends it back (the person who wrote, edited or submitted it can't
#                      approve it unless they're the only active approver and an Owner)
#   approved           ready: send now, or schedule it
#   scheduled          goes out at scheduled_for (EmailCampaignDueJob starts it)
#   sending            recipient rows are being sent in batches (EmailCampaignSender)
#   sent               every recipient row is settled
#   stopped            someone stopped it part way; rows not yet claimed are skipped ("stopped")
#
# Any change to the words or the segment sends it back to draft and clears the approval, so what
# goes out is always exactly what was approved. lock_version makes an approval of a version that
# changed since the approver looked fail instead of approving something they didn't read.
class EmailCampaign < ApplicationRecord
  include RichTextFields

  STATUSES = %w[draft awaiting_approval approved scheduled sending sent stopped].freeze
  EDITABLE = %w[draft awaiting_approval approved].freeze
  SUBJECT_MAX = 150
  PREHEADER_MAX = 150
  BODY_MAX = 10_000
  # How far ahead a send can be scheduled.
  SCHEDULE_LIMIT = 90.days

  STATUS_WORDS = {
    "draft" => "Draft", "awaiting_approval" => "Waiting for approval", "approved" => "Approved",
    "scheduled" => "Scheduled", "sending" => "Sending", "sent" => "Sent", "stopped" => "Stopped"
  }.freeze

  belongs_to :created_by_staff_user, class_name: "StaffUser"
  belongs_to :last_edited_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :submitted_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :approved_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :started_by_staff_user, class_name: "StaffUser", optional: true
  has_many :recipients, class_name: "EmailCampaignRecipient", dependent: :restrict_with_exception

  rich_text_fields :body_markdown

  before_validation do
    self.subject = subject.to_s.strip
    self.preheader = preheader.to_s.strip.presence
    self.body_markdown = body_markdown.to_s
  end

  validates :status, inclusion: { in: STATUSES }
  validates :subject, presence: true, length: { maximum: SUBJECT_MAX }
  validates :preheader, length: { maximum: PREHEADER_MAX }
  validates :body_markdown, length: { maximum: BODY_MAX }
  validate :body_has_words
  # Only when it changes: a drawing or list removed after approval mustn't block sending.
  validate :segment_is_valid, if: -> { new_record? || will_save_change_to_segment? }

  def editable? = EDITABLE.include?(status)

  # Who may not approve it: whoever wrote, last changed or submitted it.
  def authored_by?(staff_user)
    [ created_by_staff_user_id, last_edited_by_staff_user_id, submitted_by_staff_user_id ].include?(staff_user&.id)
  end

  def status_words = STATUS_WORDS.fetch(status, status)

  private

  def body_has_words
    errors.add(:body_markdown, "can't be empty. Write the email first.") if body_markdown.strip.empty?
  end

  def segment_is_valid
    self.segment = CampaignSegment.normalize(segment)
  rescue CampaignSegment::Invalid => e
    errors.add(:segment, e.message)
  end
end
