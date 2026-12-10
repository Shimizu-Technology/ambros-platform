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
  TEAMS = Inquiry::TEAM_LABELS.keys.freeze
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

  scope :for_kind, ->(kind) { where(alert_kind: kind) }

  # The addresses for one alert, most specific match first. Each tier is tried in order and the
  # first with anyone in it wins, so a Guam sales person replaces (not joins) the all-islands
  # backup for Guam sales inquiries.
  #
  #   new_inquiry:     team + island, team + every island, every team + island, every team + every island
  #   new_application: island, every island
  def self.tiers_for(kind, branch_id:, team: nil)
    rows = for_kind(kind).to_a
    combos =
      if kind == "new_inquiry"
        [ [ team, branch_id ], [ team, nil ], [ nil, branch_id ], [ nil, nil ] ]
      else
        [ [ nil, branch_id ], [ nil, nil ] ]
      end
    combos.uniq.map do |tier_team, tier_branch|
      rows.select { |r| r.team == tier_team && r.branch_id == tier_branch }.map(&:email)
    end
  end

  def self.personal_domain?(address)
    PlatformMode::PERSONAL_EMAIL_DOMAINS.include?(address.to_s.split("@", 2).last.to_s.downcase)
  end

  def admin_payload
    {
      id: id,
      alert_kind: alert_kind,
      team: team,
      team_label: team && Inquiry::TEAM_LABELS[team],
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
