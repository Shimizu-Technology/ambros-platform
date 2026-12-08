class ServiceMarket < ApplicationRecord
  REGION_GROUPS = %w[fsm marshall_islands].freeze

  belongs_to :serving_branch, class_name: "Branch", inverse_of: :service_markets

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true
  validates :name, presence: true
  validates :region_group, presence: true, inclusion: { in: REGION_GROUPS }
  validates :sort_order, numericality: { only_integer: true }
  validates :active, inclusion: { in: [ true, false ] }

  scope :active, -> { where(active: true) }
  scope :ordered, -> { order(sort_order: :asc, id: :asc) }

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase if slug.present?
    self.name = name.to_s.strip if name.present?
    self.region_group = region_group.to_s.strip.downcase if region_group.present?
    self.description = description.to_s.strip.presence
  end
end
