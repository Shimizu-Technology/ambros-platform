class AuditLog < ApplicationRecord
  PROHIBITED_METADATA_KEYS = %w[
    email
    e_mail
    phone
    phone_e164
    phone_number
    dob
    birth_date
    date_of_birth
    full_name
    name
    applicant_name
    address
    street_address
    ssn
    passport
    filename
    original_filename
  ].freeze

  EMAIL_LIKE_VALUE = /\A[^\s@]+@[^\s@]+\.[^\s@]+\z/

  validates :actor_role, presence: true
  validates :action, presence: true
  validates :target_type, presence: true
  validates :target_id, presence: true

  before_update :prevent_mutation
  before_destroy :prevent_mutation

  def self.record!(actor:, action:, target_type:, target_id:, metadata: {}, request_id: nil, actor_role: nil)
    create!(
      actor_staff_user_id: actor&.id,
      actor_role: actor_role || actor&.primary_role || "system",
      action: action.to_s,
      target_type: target_type.to_s,
      target_id: target_id.to_s,
      metadata_json: sanitize_metadata(metadata),
      request_id: request_id
    )
  end

  def self.sanitize_metadata(value)
    case value
    when Hash
      value.each_with_object({}) do |(key, entry), acc|
        normalized_key = key.to_s.downcase
        next if PROHIBITED_METADATA_KEYS.include?(normalized_key)
        next if normalized_key.include?("email") || normalized_key.include?("phone") || normalized_key.include?("dob") || normalized_key.include?("birth")

        sanitized = sanitize_metadata(entry)
        acc[key.to_s] = sanitized unless sanitized.nil?
      end
    when Array
      value.map { |item| sanitize_metadata(item) }.compact
    when String
      EMAIL_LIKE_VALUE.match?(value.strip) ? "[redacted]" : value
    else
      value
    end
  end

  private

  def prevent_mutation
    raise ActiveRecord::ReadOnlyRecord, "AuditLog records are immutable and append-only"
  end
end
