class StaffRoleAssignment < ApplicationRecord
  ROLES = %w[super_admin hr_manager marketing branch_manager rewards_ops].freeze
  GLOBAL_ONLY_ROLES = %w[super_admin marketing].freeze

  belongs_to :staff_user
  belongs_to :branch, optional: true
  belongs_to :pickup_store, optional: true

  validates :role, presence: true, inclusion: { in: ROLES }
  validate :validate_role_scope_constraints

  private

  def validate_role_scope_constraints
    return if role.blank?

    case role
    when *GLOBAL_ONLY_ROLES
      errors.add(:branch_id, "must be blank for #{role}") if branch_id.present?
      errors.add(:pickup_store_id, "must be blank for #{role}") if pickup_store_id.present?
    when "branch_manager"
      errors.add(:branch_id, "is required for branch_manager") if branch_id.blank?
      errors.add(:pickup_store_id, "must be blank for branch_manager") if pickup_store_id.present?
    when "hr_manager"
      errors.add(:pickup_store_id, "must be blank for hr_manager") if pickup_store_id.present?
    when "rewards_ops"
      errors.add(:branch_id, "must be blank for rewards_ops") if branch_id.present?
    end
  end
end
