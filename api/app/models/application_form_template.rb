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

  # The questions today's rules don't allow (LC-17), for the screen to flag. Never changed here.
  def flagged_questions
    CareersFieldValidator.flagged_questions(fields_json)
  end

  def active_job_postings_attached?
    job_postings.where(status: ACTIVE_POSTING_STATUSES).exists?
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase if slug.present?
    self.name = name.to_s.strip if name.present?
    self.description = description.to_s.strip.presence
    self.fields_json = [] if fields_json.nil?
    return unless fields_json.is_a?(Array)

    # A new question never takes a key a job using this form already asks under.
    self.fields_json = CareersFieldValidator.normalize_fields(
      fields_json, reserved_keys: job_question_keys.keys,
                   retired_keys: persisted? ? CareersFieldValidator.keys_of(fields_json_was) : []
    )
  end

  # { key => job title } for the jobs' own questions on every job using this form.
  def job_question_keys
    return {} if new_record?

    job_postings.pluck(:title, :custom_fields_json).each_with_object({}) do |(title, fields), keys|
      Array(fields).each do |field|
        key = field.is_a?(Hash) ? field["key"].to_s : ""
        keys[key] ||= title if key.present?
      end
    end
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
    # A save that leaves the questions alone (renaming, switching it off) isn't refused for one a
    # newer rule flags (LC-17); changing them, or switching the form on, is.
    check = new_record? || will_save_change_to_fields_json? || (active? && will_save_change_to_active?)
    CareersFieldValidator.validate_fields(fields_json, errors: errors, attribute: :fields_json, check_prohibited: check)
    return unless fields_json.is_a?(Array) && persisted?

    # A key sent back that a job using this form already asks under would make that job's
    # application ask two questions under one key.
    job_keys = job_question_keys
    fields_json.each_with_index do |field, index|
      next unless field.is_a?(Hash) && (title = job_keys[field["key"].to_s])

      subject = CareersFieldValidator.question_subject(field["label"].to_s.strip, index)
      errors.add(:fields_json, "#{subject} clashes with a question on the job \"#{title}\", which uses this form. " \
                               "Remove the question and add it again (it then gets its own key), " \
                               "or remove it from that job first.")
    end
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
