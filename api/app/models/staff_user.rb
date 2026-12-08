class StaffUser < ApplicationRecord
  MFA_REQUIRED_ROLES = %w[super_admin hr_manager].freeze

  encrypts :email, deterministic: true, downcase: true
  encrypts :full_name

  belongs_to :invited_by, class_name: "StaffUser", foreign_key: :invited_by_staff_user_id, optional: true
  has_many :staff_role_assignments, dependent: :destroy

  before_validation :normalize_email

  validates :email, presence: true,
                    format: { with: URI::MailTo::EMAIL_REGEXP },
                    uniqueness: true
  validates :full_name, presence: true, length: { maximum: 160 }
  validates :clerk_user_id, uniqueness: true, allow_nil: true
  validates :clerk_invitation_id, uniqueness: true, allow_nil: true

  scope :active, -> { where(deactivated_at: nil) }
  scope :deactivated, -> { where.not(deactivated_at: nil) }

  def active?
    deactivated_at.nil?
  end

  def deactivated?
    deactivated_at.present?
  end

  def roles
    staff_role_assignments.map(&:role).uniq
  end

  def has_role?(role)
    staff_role_assignments.any? { |assignment| assignment.role == role.to_s }
  end

  def mfa_required?
    staff_role_assignments.any? { |assignment| MFA_REQUIRED_ROLES.include?(assignment.role) }
  end

  def primary_role
    return "super_admin" if has_role?("super_admin")

    staff_role_assignments.first&.role || "unassigned"
  end

  def record_invitation!(invited_by: nil, clerk_invitation_id: nil)
    update!(
      clerk_invitation_id: clerk_invitation_id.presence || self.clerk_invitation_id,
      invited_at: Time.current,
      invited_by: invited_by || self.invited_by
    )
  end

  def deactivate!
    update!(deactivated_at: Time.current)
  end

  private

  def normalize_email
    self.email = email.to_s.strip.downcase if email.present?
  end
end
