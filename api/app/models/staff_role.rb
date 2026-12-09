# A role is an editable bundle of permissions (spec §3a). Built-in roles keep fixed slugs; custom
# roles get `custom-<id>`. The slug, built_in and is_owner never change (DB trigger). Owner holds
# no permission rows: every check treats it as holding everything.
class StaffRole < ApplicationRecord
  has_many :staff_role_permissions, -> { order(:permission_key) }, dependent: :delete_all, inverse_of: :staff_role
  has_many :staff_role_assignments, dependent: :restrict_with_exception

  before_validation :normalize_name
  before_create :assign_custom_slug

  validates :name, presence: true, length: { maximum: 80 }
  validates :name, uniqueness: { case_sensitive: false }
  validates :description, length: { maximum: 500 }
  validates :slug, presence: true, on: :update
  validate :owner_must_be_built_in
  validate :built_in_default_names_reserved

  scope :ordered, -> { order(built_in: :desc, is_owner: :desc, id: :asc) }

  def self.owner
    find_by(is_owner: true)
  end

  def owner?
    is_owner?
  end

  def custom?
    !built_in?
  end

  # { "permission.key" => "view" | "manage" }
  def permission_levels
    staff_role_permissions.to_h { |permission| [ permission.permission_key, permission.level ] }
  end

  private

  # Each built-in's default name stays free for it, so "Reset to default" always works: no
  # other role (custom or another built-in) may take it. The built-in itself may use it or any
  # unused name.
  def built_in_default_names_reserved
    return if name.blank?

    reserved = StaffRoleDefaults::ROLES.find { |definition| definition[:name].casecmp?(name) }
    return if reserved.nil? || (built_in? && slug == reserved[:slug])

    errors.add(:name, "#{name} is reserved for the built-in #{reserved[:name]} role")
  end

  def normalize_name
    self.name = name.to_s.strip.gsub(/\s+/, " ") unless name.nil?
  end

  def assign_custom_slug
    return if slug.present?

    self.id ||= self.class.connection.select_value("SELECT nextval('staff_roles_id_seq')").to_i
    self.slug = "custom-#{id}"
  end

  def owner_must_be_built_in
    errors.add(:is_owner, "is only allowed on the built-in Owner role") if is_owner? && !built_in?
  end
end
