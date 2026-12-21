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
  before_save :stamp_closed_at
  after_save :extend_applicant_retention_on_close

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
  validate :refuse_opening_with_flagged_form

  # A job that was ever public is an advertisement of a job opening (29 CFR 1627.3(b)(1)(vi)): kept
  # at least this long after it closes (LC-16).
  CLOSED_KEEP_PERIOD = 12.months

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

  # The questions an applicant answers, online, on paper or on the printable form.
  def effective_fields
    template_fields =
      if application_form_template&.active?
        Array(application_form_template.fields_json)
      else
        []
      end

    # A question today's rules refuse (LC-17) is never asked, even on a job that's already open: it
    # stays saved and flagged on the admin screens until staff change it.
    CareersFieldValidator.servable(template_fields + Array(custom_fields_json))
  end

  # A short fingerprint of the questions an applicant answers (each key, kind of answer, choices
  # and whether it must be answered). The apply page sends back the one it loaded with; a
  # different one means HR changed the questions meanwhile.
  def form_version
    shape = effective_fields.map do |field|
      f = field.is_a?(Hash) ? field.transform_keys(&:to_s) : {}
      [ f["key"].to_s, f["field_type"].to_s, Array(f["options"]).map(&:to_s), f["required"] == true ]
    end
    Digest::SHA256.hexdigest(shape.to_json).first(16)
  end

  # This job's own questions and its form's that today's rules don't allow (LC-17), for the screen
  # to flag. Never changed here.
  def flagged_questions
    own = CareersFieldValidator.flagged_questions(custom_fields_json)
    form = application_form_template&.active? ? CareersFieldValidator.flagged_questions(application_form_template.fields_json) : []
    own.map { |q| q.merge(source: "job") } + form.map { |q| q.merge(source: "form") }
  end

  # Why this job can't be deleted yet, or nil. A job people applied to is closed, never deleted
  # (its applications are kept); one that was posted publicly is kept 12 months after it closes.
  def deletion_blocker(at: Time.current)
    return :has_applications if job_applications.exists?
    return nil if published_at.nil?
    return :recently_public unless status == "closed" && closed_at.present? && closed_at <= at - CLOSED_KEEP_PERIOD

    nil
  end

  def application_pdf_path
    "/api/v1/public/jobs/#{slug}/application.pdf"
  end

  # Check again at redirect time for older rows and changes to the site's configured origins.
  def trusted_printable_pdf_url
    return if printable_pdf_url.blank? || printable_pdf_url.match?(UNSAFE_URL_CHARS)

    uri = URI.parse(printable_pdf_url)
    return unless uri.is_a?(URI::HTTPS) && uri.host.present? && !uri.userinfo && uri.port == 443

    hosts = [ ENV["MEDIA_CDN_BASE_URL"], ENV["AMBROS_SITE_URL"] ].filter_map do |base|
      URI.parse(base.to_s.strip).host&.downcase
    end
    printable_pdf_url if hosts.include?(uri.host.downcase)
  rescue URI::InvalidURIError
    nil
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
      # A job's own new questions get "job_" keys no form question uses. An existing one keeps its
      # key: if the job's (new) form asks under the same key, the save is refused (see
      # validate_custom_fields_json) rather than quietly moving the answers people already gave.
      self.custom_fields_json = CareersFieldValidator.normalize_fields(
        custom_fields_json, reserved_keys: template_field_keys, prefix: "job_",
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

  # When the job was last closed; reopening it clears the date (a later close sets a new one).
  def stamp_closed_at
    return unless new_record? || will_save_change_to_status?

    self.closed_at = status == "closed" ? Time.current : nil
  end

  # Closing a job is a personnel action for everyone who applied (LC-16, 29 CFR 1602.14): each
  # application is kept at least 12 months from now.
  def extend_applicant_retention_on_close
    return unless saved_change_to_status? && status == "closed"

    JobApplication.extend_retention_for_posting!(id, at: closed_at)
  end

  # A job can't go live while it, or its form, asks a question today's rules don't allow (LC-17).
  def refuse_opening_with_flagged_form
    return unless status == "open"
    return unless new_record? || will_save_change_to_status? || will_save_change_to_application_form_template_id?

    form = defined?(@form_for_keys) ? @form_for_keys : application_form_template
    return unless form&.active? && CareersFieldValidator.flagged_questions(form.fields_json).any?

    errors.add(:base, "The form \"#{form.name}\" asks a question Guam law doesn't allow. " \
                      "Fix it on the Application forms screen before opening this job.")
  end

  # Once a job has been public, it stays marked as published (LC-16): clearing the date, or moving
  # the job back to draft, can't make it deletable. Staff close it instead.
  def sync_published_at
    self.published_at = published_at_in_database if published_at.nil? && published_at_in_database.present?
    self.published_at = Time.current if status == "open" && published_at.nil?
  end

  def validate_printable_pdf_url
    return if printable_pdf_url.blank? || trusted_printable_pdf_url

    errors.add(:printable_pdf_url, "must be an HTTPS URL on the Ambros site or media CDN")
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
    form_keys = template_field_keys
    clashing = []
    if custom_fields_json.is_a?(Array)
      custom_fields_json.each_with_index do |field, index|
        next unless field.is_a?(Hash) && form_keys.include?(field["key"].to_s)

        clashing << field["key"].to_s
        subject = CareersFieldValidator.question_subject(field["label"].to_s.strip, index)
        form_name = (defined?(@form_for_keys) ? @form_for_keys : application_form_template)&.name
        errors.add(:custom_fields_json,
                   "#{subject} on this job asks under the same key as a question on the form " \
                   "\"#{form_name}\". Remove it from this job and add it again, or pick another form.")
      end
    end

    CareersFieldValidator.validate_fields(
      custom_fields_json,
      errors: errors,
      attribute: :custom_fields_json,
      reserved_keys: form_keys - clashing,
      # A save that leaves the questions alone (closing the job) isn't refused for one a newer rule
      # flags; changing them, or opening the job, is.
      check_prohibited: new_record? || will_save_change_to_custom_fields_json? ||
                        (status == "open" && will_save_change_to_status?)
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
