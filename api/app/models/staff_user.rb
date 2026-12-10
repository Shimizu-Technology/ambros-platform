class StaffUser < ApplicationRecord
  ASSIGNMENT_INCLUDES = { staff_role_assignments: [ :branch, :pickup_store, { staff_role: :staff_role_permissions } ] }.freeze

  encrypts :email, deterministic: true, downcase: true
  encrypts :full_name

  belongs_to :invited_by, class_name: "StaffUser", foreign_key: :invited_by_staff_user_id, optional: true
  has_many :staff_role_assignments, -> { order(:id) }, dependent: :destroy, inverse_of: :staff_user

  before_validation :normalize_email

  validates :email, presence: true,
                    format: { with: URI::MailTo::EMAIL_REGEXP },
                    uniqueness: true
  validates :full_name, presence: true, length: { maximum: 160 }
  validates :clerk_user_id, uniqueness: true, allow_nil: true
  validates :clerk_invitation_id, uniqueness: true, allow_nil: true

  # How long a new person's first Clerk invite may still be in flight (the client's open and
  # read timeouts are 5s and 10s); during it, other Owner changes to that person are refused.
  INVITE_DELIVERY_WINDOW = 2.minutes

  scope :active, -> { where(deactivated_at: nil) }
  # Created by an Owner but no invite delivered yet: never bound at sign-in until delivery is
  # recorded (spec §3a: a refused invite must not leave usable access behind).
  scope :invite_undelivered, -> { where(clerk_user_id: nil, invited_at: nil).where.not(invited_by_staff_user_id: nil) }
  scope :deactivated, -> { where.not(deactivated_at: nil) }
  scope :with_access, -> { includes(ASSIGNMENT_INCLUDES) }
  # Spec §3a "active Owner": not deactivated, bound to a signed-in Clerk account (not a pending
  # invite), and holding an all-scope Owner assignment.
  scope :active_owners, lambda {
    active.where.not(clerk_user_id: nil).where(
      id: StaffRoleAssignment.joins(:staff_role)
                             .where(staff_roles: { is_owner: true }, branch_id: nil, pickup_store_id: nil)
                             .select(:staff_user_id)
    )
  }

  def active?
    deactivated_at.nil?
  end

  def invite_undelivered?
    clerk_user_id.nil? && invited_at.nil? && invited_by_staff_user_id.present?
  end

  # The first invite may still be on its way to Clerk, and a refusal would remove this person.
  def invite_in_flight?
    invite_undelivered? && created_at > INVITE_DELIVERY_WINDOW.ago
  end

  def deactivated?
    deactivated_at.present?
  end

  def ability
    StaffAbility.new(self)
  end

  def owner_assignment?
    staff_role_assignments.any? { |assignment| assignment.owner? && assignment.all_scope? }
  end

  def active_owner?
    active? && clerk_user_id.present? && owner_assignment?
  end

  # Two-step sign-in is required while the Owner switch is on and effective access (after scope)
  # includes Owner or any sensitive permission (spec §3a; StaffAbility#mfa_required?). Computed
  # from the loaded rows, never from a stored flag. Pass mfa_enforced when the caller has already
  # read the switch this request, so a list of people doesn't read it once per person.
  def mfa_required?(mfa_enforced: nil)
    StaffAbility.new(self, active: true, mfa_enforced: mfa_enforced).mfa_required?
  end

  # The audit actor_role: the role slug, with `owner` first.
  def primary_role
    return StaffRoleDefaults::OWNER_SLUG if owner_assignment?

    staff_role_assignments.min_by(&:id)&.staff_role&.slug || "unassigned"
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
