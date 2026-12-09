# One permission key and level on a role, checked against the code catalog (spec §3a).
class StaffRolePermission < ApplicationRecord
  belongs_to :staff_role, inverse_of: :staff_role_permissions

  validates :permission_key, presence: true, uniqueness: { scope: :staff_role_id }
  validates :level, inclusion: { in: StaffPermissionCatalog::LEVELS }
  validate :key_and_level_in_catalog
  validate :not_on_owner_role

  private

  def key_and_level_in_catalog
    return if permission_key.blank?

    unless StaffPermissionCatalog.key?(permission_key)
      errors.add(:permission_key, "is not a known permission")
      return
    end

    permission = StaffPermissionCatalog.fetch(permission_key)
    return if level.blank? || permission.allows_level?(level)

    errors.add(:level, "#{level} is not allowed for #{permission_key} (allowed: #{permission.levels.join(', ')})")
  end

  def not_on_owner_role
    errors.add(:staff_role, "Owner holds no permission rows") if staff_role&.owner?
  end
end
