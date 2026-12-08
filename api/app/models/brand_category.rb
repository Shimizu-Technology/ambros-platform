class BrandCategory < ApplicationRecord
  SLUGS = %w[
    beer
    wine
    liquor
    non-alcoholic
    sweets-snacks
    tobacco
    specialty-other
  ].freeze
  ALLOWED_SLUGS = SLUGS

  REGULATED_SLUGS = %w[beer wine liquor tobacco].freeze
  MAX_SORT_ORDER = 2_147_483_647

  has_many :brands, dependent: :restrict_with_exception

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true, inclusion: { in: ALLOWED_SLUGS }
  validates :name, presence: true
  validates :regulated_category, inclusion: { in: [ true, false ] }
  validates :sort_order,
            numericality: {
              only_integer: true,
              greater_than_or_equal_to: 0,
              less_than_or_equal_to: MAX_SORT_ORDER
            }
  validates :active, inclusion: { in: [ true, false ] }

  validate :enforce_regulated_slug_lock

  scope :active, -> { where(active: true) }
  scope :ordered, -> { order(:sort_order, :id) }

  def regulated?
    REGULATED_SLUGS.include?(slug)
  end

  def tobacco?
    slug == "tobacco"
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase if slug.present?
    self.name = name.to_s.strip if name.present?
    self.description = description.to_s.strip.presence
  end

  def enforce_regulated_slug_lock
    return unless SLUGS.include?(slug)

    if regulated? && !regulated_category?
      errors.add(:regulated_category, "must remain true for regulated categories (#{REGULATED_SLUGS.join(', ')})")
    elsif !regulated? && regulated_category?
      errors.add(:regulated_category, "must remain false for non-regulated categories")
    end
  end
end
