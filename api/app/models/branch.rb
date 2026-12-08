class Branch < ApplicationRecord
  has_many :staff_role_assignments, dependent: :restrict_with_exception

  validates :slug, presence: true, uniqueness: true
  validates :name, presence: true
  validates :territory_code, presence: true
  validates :timezone, presence: true

  scope :active, -> { where(active: true) }
end
