# The one row of Owner-only staff security switches (see the migration). Changed only through
# Api::V1::Admin::StaffSecuritySettingsController, under StaffAccessAdmin.as_owner.
class StaffSecuritySetting < ApplicationRecord
  belongs_to :updated_by_staff_user, class_name: "StaffUser", optional: true

  validates :singleton_guard, inclusion: { in: [ true ] }
  validates :require_staff_mfa, inclusion: { in: [ true, false ] }

  # Read once per request by StaffAbility. No row means off.
  def self.require_staff_mfa?
    where(singleton_guard: true).pick(:require_staff_mfa) == true
  end

  # The row for reading, or an unsaved all-defaults row when none exists (reads never write).
  def self.current
    includes(:updated_by_staff_user).first || new(singleton_guard: true, require_staff_mfa: false)
  end

  def self.ensure_defaults!
    existing = first
    return existing if existing

    create!(singleton_guard: true, require_staff_mfa: false)
  rescue ActiveRecord::RecordNotUnique
    first!
  end

  # What the Owner's Staff screen shows: the switch, who changed it last and when, and the
  # permissions the switch covers (whatever the catalog marks sensitive, plus Owner).
  def admin_payload
    {
      require_staff_mfa: require_staff_mfa,
      updated_at: persisted? && updated_by_staff_user_id ? updated_at.iso8601 : nil,
      updated_by: updated_by_staff_user && { id: updated_by_staff_user.id, full_name: updated_by_staff_user.full_name },
      sensitive_permissions: StaffPermissionCatalog.all.select(&:sensitive).map do |permission|
        { key: permission.key, label: permission.label, noun: permission.noun }
      end
    }
  end
end
