require "uri"

# "Who to contact for what" (spec §2 item 11a, §3 `contact_desks`). A desk is role-based by
# default (a team, not a person); it names someone only when admin sets a display name. Every
# channel is optional and is rendered only when set. Desks never carry images, so the 21+
# beer and wine desk is plain text and is listed without the age gate.
class ContactDesk < ApplicationRecord
  # Desks are hydrated live, but the static build re-runs too so prerendered pages never lag.
  include TriggersNetlifyRebuild

  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  # A dialable international number: a leading +, then digits with optional spaces, dots,
  # dashes or parentheses (for example "+1 (671) 477-1826").
  PHONE_FORMAT = /\A\+[0-9][0-9 ().-]{5,22}\z/
  WHATSAPP_FORMAT = /\A\+[1-9]\d{6,14}\z/
  # Tobacco stays a text-only corporate directory (AGENTS.md §3): no sales desk links to it.
  REFUSED_CATEGORY_SLUGS = %w[tobacco].freeze

  # The display name is a person's name, so it is encrypted at rest like other PII columns.
  encrypts :display_contact_name

  belongs_to :branch

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true, length: { maximum: 80 }, format: { with: SLUG_FORMAT }
  validates :name, presence: true, length: { maximum: 80 }
  validates :description, length: { maximum: 280 }
  validates :hours_text, length: { maximum: 120 }
  validates :display_contact_name, length: { maximum: 80 }
  validates :phone, format: { with: PHONE_FORMAT, message: "must be an international number starting with +" },
                    allow_nil: true
  validates :whatsapp_e164, format: { with: WHATSAPP_FORMAT, message: "must be E.164, for example +16714771826" },
                            allow_nil: true
  validates :email, format: { with: URI::MailTo::EMAIL_REGEXP }, length: { maximum: 254 }, allow_nil: true
  validates :position, numericality: { only_integer: true, greater_than_or_equal_to: 0, less_than_or_equal_to: 100_000 }
  validates :uses_main_line, :active, :is_demo_placeholder, inclusion: { in: [ true, false ] }

  validate :validate_phone_digits
  validate :validate_brand_category_slugs
  validate :refuse_personal_email_domain
  validate :refuse_demo_placeholder_in_production

  scope :ordered, -> { joins(:branch).order("branches.sort_order ASC", position: :asc, id: :asc) }

  # Active desks on active branches. Demo placeholders never serve in production mode.
  def self.public_ordered(mode: PlatformMode.current)
    relation = where(active: true).joins(:branch).merge(Branch.active).includes(:branch).ordered
    relation = relation.where(is_demo_placeholder: false) if mode.to_s == "production"
    relation
  end

  # Desks linked to a regulated (21+) division get a text "21+" tag. They never show
  # product imagery, so they do not open the age gate.
  def age_restricted?
    (brand_category_slugs & BrandCategory::REGULATED_SLUGS).any?
  end

  def main_line_phone
    uses_main_line? ? branch&.phone.presence : nil
  end

  def public_payload
    {
      id: id,
      slug: slug,
      name: name,
      description: description,
      hours_text: hours_text,
      branch: branch && {
        slug: branch.slug,
        name: branch.name,
        territory_code: branch.territory_code
      },
      brand_category_slugs: brand_category_slugs,
      age_restricted: age_restricted?,
      phone: phone,
      whatsapp_e164: whatsapp_e164,
      email: email,
      main_line_phone: main_line_phone,
      display_contact_name: display_contact_name,
      is_demo_placeholder: is_demo_placeholder?,
      position: position
    }
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase
    self.name = name.to_s.strip
    self.description = description.to_s.strip.presence
    self.hours_text = hours_text.to_s.strip.presence
    self.phone = phone.to_s.strip.presence
    self.whatsapp_e164 = whatsapp_e164.to_s.gsub(/[\s().-]/, "").presence
    self.email = email.to_s.strip.downcase.presence
    self.display_contact_name = display_contact_name.to_s.strip.presence
    self.brand_category_slugs = Array(brand_category_slugs).map { |value| value.to_s.strip.downcase }
                                                          .reject(&:empty?).uniq
  end

  def validate_phone_digits
    return if phone.nil?

    digits = phone.gsub(/\D/, "")
    errors.add(:phone, "must have 7 to 15 digits") unless digits.length.between?(7, 15)
  end

  def validate_brand_category_slugs
    return if brand_category_slugs.empty?

    refused = brand_category_slugs & REFUSED_CATEGORY_SLUGS
    if refused.any?
      errors.add(:brand_category_slugs, "cannot include #{refused.join(', ')} (tobacco stays a text-only corporate directory)")
    end

    known = BrandCategory.where(slug: brand_category_slugs).pluck(:slug)
    unknown = brand_category_slugs - known - refused
    errors.add(:brand_category_slugs, "has unknown division(s): #{unknown.join(', ')}") if unknown.any?
  end

  def refuse_personal_email_domain
    return if email.nil?

    domain = email.split("@").last.to_s
    return unless PlatformMode::PERSONAL_EMAIL_DOMAINS.include?(domain)

    errors.add(:email, "must be a company address, not a personal mailbox")
  end

  def refuse_demo_placeholder_in_production
    return unless is_demo_placeholder? && PlatformMode.current == "production"
    return unless new_record? || active? || will_save_change_to_is_demo_placeholder?

    errors.add(:is_demo_placeholder, "cannot create or activate demo placeholder desks in production mode")
  end
end
