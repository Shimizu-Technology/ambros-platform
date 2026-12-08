class ApplicationFormTemplate < ApplicationRecord
  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/

  belongs_to :branch, optional: true
  has_many :job_postings, dependent: :nullify

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true, format: { with: SLUG_FORMAT }
  validates :name, presence: true, length: { maximum: 160 }
  validates :description, length: { maximum: 2000 }, allow_blank: true
  validates :active, inclusion: { in: [ true, false ] }

  validate :validate_branch_exists
  validate :validate_fields_json

  scope :global, -> { where(branch_id: nil) }
  scope :active, -> { where(active: true) }
  scope :ordered, -> { order(Arel.sql("branch_id IS NOT NULL"), :name, :id) }

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase if slug.present?
    self.name = name.to_s.strip if name.present?
    self.description = description.to_s.strip.presence
    self.fields_json = [] if fields_json.nil?
    self.fields_json = CareersFieldValidator.normalize_fields(fields_json) if fields_json.is_a?(Array)
  end

  def validate_branch_exists
    return if branch_id.nil?
    return if branch.present?

    errors.add(:branch_id, "must reference an existing branch")
  end

  def validate_fields_json
    CareersFieldValidator.validate_fields(fields_json, errors: errors, attribute: :fields_json)
  end
end
