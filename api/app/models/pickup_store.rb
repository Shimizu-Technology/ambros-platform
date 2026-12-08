class PickupStore < ApplicationRecord
  has_many :staff_role_assignments, dependent: :restrict_with_exception

  validates :slug, presence: true, uniqueness: true
  validates :name, presence: true
  validates :village, presence: true

  scope :active, -> { where(active: true) }
end
