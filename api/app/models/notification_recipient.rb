# Who gets a staff alert email (slice N1a). Managed by an Owner on the "Who gets emails" screen.
#
#   new_inquiry      a team (or every team) on an island (or every island)
#   new_application  an island (or every island)
#
# The address is a work address: personal mail domains (gmail.com and the like) are refused, so
# customer and applicant alerts never land in a private inbox. That was already the rule for the
# environment-variable recipients; this table keeps it.
class NotificationRecipient < ApplicationRecord
  ALERT_KINDS = %w[new_inquiry new_application].freeze
  TEAMS = Inquiry::ROUTING_LABELS.keys.freeze
  MAX_PER_KIND = 100

  encrypts :email, deterministic: true, downcase: true

  belongs_to :branch, optional: true
  belongs_to :created_by_staff_user, class_name: "StaffUser", optional: true

  before_validation :normalize

  validates :alert_kind, inclusion: { in: ALERT_KINDS, message: "isn't an alert we send" }
  validates :team, inclusion: { in: TEAMS, message: "isn't one of the inquiry teams" }, allow_nil: true
  validate :team_only_for_inquiries
  validate :work_email
  validates :email, uniqueness: { scope: %i[alert_kind team branch_id], message: "already gets this email" }

  scope :for_kind, ->(kind) { where(alert_kind: kind).order(:id) }

  # Which rows win for which alert, and where the island's contact email fits, is
  # StaffAlertEmail::TIERS.

  def self.personal_domain?(address)
    PlatformMode::PERSONAL_EMAIL_DOMAINS.include?(address.to_s.split("@", 2).last.to_s.downcase)
  end

  def admin_payload
    {
      id: id,
      alert_kind: alert_kind,
      team: team,
      team_label: team && Inquiry::ROUTING_LABELS[team],
      branch_id: branch_id,
      branch_name: branch&.name,
      email: email,
      created_at: created_at.iso8601
    }
  end

  private

  def normalize
    self.team = team.to_s.strip.presence
    self.email = email.to_s.strip.downcase.presence
  end

  def team_only_for_inquiries
    errors.add(:team, "can only be chosen for inquiry emails") if team.present? && alert_kind != "new_inquiry"
  end

  def work_email
    if email.blank?
      errors.add(:email, "is needed")
    elsif !PlatformMode::SIMPLE_EMAIL_REGEX.match?(email)
      errors.add(:email, "doesn't look like an email address")
    elsif self.class.personal_domain?(email)
      errors.add(:email, "must be a work address. Personal addresses like Gmail can't get these emails")
    end
  end
end
