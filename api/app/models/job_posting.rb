require "uri"

class JobPosting < ApplicationRecord
  include TriggersNetlifyRebuild

  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  EMPLOYMENT_TYPES = %w[full_time part_time seasonal temporary].freeze
  STATUSES = %w[draft open closed].freeze
  MAX_SORT_ORDER = 2_147_483_647
  UNSAFE_URL_CHARS = /[\x00-\x20\x7f\\]/

  belongs_to :branch
  belongs_to :application_form_template, optional: true
  has_many :job_applications, dependent: :restrict_with_exception
  has_many :pending_uploads, dependent: :destroy

  before_validation :read_form_for_keys
  before_validation :normalize_fields
  before_validation :assign_slug_from_title, on: :create
  before_validation :sync_published_at

  validates :slug, presence: true, uniqueness: true, format: { with: SLUG_FORMAT }
  validates :title, presence: true, length: { maximum: 160 }
  validates :department, length: { maximum: 120 }, allow_blank: true
  validates :employment_type, presence: true, inclusion: { in: EMPLOYMENT_TYPES }
  validates :location_label, length: { maximum: 160 }, allow_blank: true
  validates :summary, presence: true
  validates :compensation_note, length: { maximum: 160 }, allow_blank: true
  validates :status, presence: true, inclusion: { in: STATUSES }
  validates :sort_order,
            numericality: {
              only_integer: true,
              greater_than_or_equal_to: 0,
              less_than_or_equal_to: MAX_SORT_ORDER
            }
  validates :is_sample, inclusion: { in: [ true, false ] }

  validate :validate_printable_pdf_url
  validate :validate_template_branch_scope
  validate :validate_custom_fields_json
  validate :refuse_sample_in_production
  validate :refuse_branch_change_with_applications, on: :update

  scope :publicly_open, lambda { |mode: PlatformMode.current, at: Time.current|
    rel = where(status: "open").where("closes_at IS NULL OR closes_at > ?", at)
    rel = rel.where(is_sample: false) if mode.to_s == "production"
    rel.order(sort_order: :asc, published_at: :desc, id: :desc)
  }

  def publicly_open?(mode: PlatformMode.current, at: Time.current)
    return false unless status == "open"
    return false if mode.to_s == "production" && is_sample?
    return false if closes_at.present? && closes_at <= at

    true
  end

  def effective_fields
    template_fields =
      if application_form_template&.active?
        Array(application_form_template.fields_json)
      else
        []
      end

    template_fields + Array(custom_fields_json)
  end

  def application_pdf_path
    "/api/v1/public/jobs/#{slug}/application.pdf"
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase if slug.present?
    self.title = title.to_s.strip if title.present?
    self.department = department.to_s.strip.presence
    self.employment_type = employment_type.to_s.strip.downcase if employment_type.present?
    self.location_label = location_label.to_s.strip.presence
    self.summary = summary.to_s.strip if summary.present?
    self.responsibilities = responsibilities.to_s.strip.presence
    self.qualifications = qualifications.to_s.strip.presence
    self.compensation_note = compensation_note.to_s.strip.presence
    self.printable_pdf_url = printable_pdf_url.to_s.strip.presence
    self.status = status.to_s.strip.downcase if status.present?
    self.custom_fields_json = [] if custom_fields_json.nil?
    if custom_fields_json.is_a?(Array)
      # A job's own questions get "job_" keys, and one that clashes with its form's (a job moved
      # to another form) gets a fresh key.
      self.custom_fields_json = CareersFieldValidator.normalize_fields(
        custom_fields_json, reserved_keys: template_field_keys, prefix: "job_", rekey_reserved: true,
                            retired_keys: CareersFieldValidator.keys_of(custom_fields_json_was)
      )
    end
  end

  # The job's form, read fresh under a FOR SHARE lock (held to the end of the save's transaction),
  # so a form edit saved at the same moment can't hand one of its new questions a key this job is
  # about to use. The form's own edits lock it FOR UPDATE, then its jobs: the same order.
  def read_form_for_keys
    @form_for_keys =
      application_form_template_id && ApplicationFormTemplate.lock("FOR SHARE").find_by(id: application_form_template_id)
  end

  def assign_slug_from_title
    self.slug = self.class.unique_slug_for(title, fallback: "job") if slug.blank? && title.present?
  end

  def template_field_keys
    form = defined?(@form_for_keys) ? @form_for_keys : application_form_template
    return [] unless form&.active?

    CareersFieldValidator.keys_of(form.fields_json)
  end

  def sync_published_at
    self.published_at = Time.current if status == "open" && published_at.nil?
  end

  def validate_printable_pdf_url
    return if printable_pdf_url.blank?

    if printable_pdf_url.match?(UNSAFE_URL_CHARS)
      errors.add(:printable_pdf_url, "must be a valid https:// URL")
      return
    end

    uri = URI.parse(printable_pdf_url)
    return if uri.is_a?(URI::HTTPS) && uri.host.present?

    errors.add(:printable_pdf_url, "must be a valid https:// URL")
  rescue URI::InvalidURIError
    errors.add(:printable_pdf_url, "must be a valid https:// URL")
  end

  def validate_template_branch_scope
    return if application_form_template_id.nil?

    if application_form_template.nil?
      errors.add(:application_form_template_id, "must reference an existing application form template")
      return
    end

    return if application_form_template.branch_id.nil?
    return if application_form_template.branch_id == branch_id

    errors.add(:application_form_template_id, "must be a global template or belong to the same branch")
  end

  def validate_custom_fields_json
    CareersFieldValidator.validate_fields(
      custom_fields_json,
      errors: errors,
      attribute: :custom_fields_json,
      reserved_keys: template_field_keys
    )
  end

  def refuse_sample_in_production
    return unless PlatformMode.current == "production" && is_sample?
    return unless new_record? || status == "open" || will_save_change_to_is_sample?

    errors.add(:is_sample, "cannot create or publish sample job postings in production mode")
  end

  def refuse_branch_change_with_applications
    return unless will_save_change_to_branch_id? && job_applications.exists?

    errors.add(:branch_id, "cannot be changed after applications have been submitted")
  end
end
