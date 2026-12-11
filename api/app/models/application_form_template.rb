class ApplicationFormTemplate < ApplicationRecord
  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  ACTIVE_POSTING_STATUSES = %w[draft open].freeze

  belongs_to :branch, optional: true
  has_many :job_postings, dependent: :nullify

  before_validation :normalize_fields
  before_validation :assign_slug_from_name, on: :create
  before_destroy :refuse_destroy_with_active_postings

  validates :slug, presence: true, uniqueness: true, format: { with: SLUG_FORMAT }
  validates :name, presence: true, length: { maximum: 160 }
  validates :description, length: { maximum: 2000 }, allow_blank: true
  validates :active, inclusion: { in: [ true, false ] }

  validate :validate_branch_exists
  validate :validate_fields_json
  validate :refuse_incompatible_branch_reassignment, on: :update

  scope :global, -> { where(branch_id: nil) }
  scope :active, -> { where(active: true) }
  scope :ordered, -> { order(Arel.sql("branch_id IS NOT NULL"), :name, :id) }

  def active_job_postings_attached?
    job_postings.where(status: ACTIVE_POSTING_STATUSES).exists?
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase if slug.present?
    self.name = name.to_s.strip if name.present?
    self.description = description.to_s.strip.presence
    self.fields_json = [] if fields_json.nil?
    self.fields_json = CareersFieldValidator.normalize_fields(fields_json) if fields_json.is_a?(Array)
  end

  def assign_slug_from_name
    self.slug = self.class.unique_slug_for(name, fallback: "form") if slug.blank? && name.present?
  end

  def validate_branch_exists
    return if branch_id.nil?
    return if branch.present?

    errors.add(:branch_id, "must reference an existing branch")
  end

  def validate_fields_json
    CareersFieldValidator.validate_fields(fields_json, errors: errors, attribute: :fields_json)
  end

  def refuse_incompatible_branch_reassignment
    return unless will_save_change_to_branch_id? && branch_id.present?
    return unless job_postings.where.not(branch_id: branch_id).exists?

    errors.add(:branch_id, "cannot be reassigned while attached job postings belong to a different branch")
  end

  def refuse_destroy_with_active_postings
    return unless active_job_postings_attached?

    errors.add(:base, "This form is still used by an open or draft job, so it can't be deleted.")
    throw(:abort)
  end
end
