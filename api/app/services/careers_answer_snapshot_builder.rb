class CareersAnswerSnapshotBuilder
  MONTH_YEAR_REGEX = /\A\d{4}-(0[1-9]|1[0-2])\z/
  MAX_TEXT_LENGTH = 500
  MAX_TEXTAREA_LENGTH = 4000

  Result = Data.define(:valid?, :snapshot, :errors)

  # enforce_required: false (a paper application with its scan attached, slice C5): the scan is
  # the record, so HR may type in only some answers. What is typed is still checked.
  def self.build(fields:, raw_answers:, enforce_required: true)
    new(fields: fields, raw_answers: raw_answers, enforce_required: enforce_required).build
  end

  def initialize(fields:, raw_answers:, enforce_required: true)
    @fields = Array(fields)
    @raw_answers = normalize_answers_hash(raw_answers)
    @enforce_required = enforce_required
  end

  def build
    errors = {}
    snapshot = []

    @fields.each do |field|
      key = field["key"].to_s
      label = field["label"].to_s
      field_type = field["field_type"].to_s
      required = field["required"] == true
      raw_value = @raw_answers[key]

      normalized_value, field_error = coerce_and_validate(field: field, raw_value: raw_value, required: required && @enforce_required)
      # A box HR didn't tick on a scanned paper form is no answer, not "No".
      normalized_value = nil if field_type == "checkbox" && !@enforce_required && !present_raw?(raw_value)
      if field_error
        errors["answers.#{key}"] = [ field_error ]
      else
        snapshot << {
          "key" => key,
          "label" => label,
          "field_type" => field_type,
          "required" => required,
          "help_text" => field["help_text"].presence,
          "section" => field["section"].presence,
          "options" => field["options"].is_a?(Array) ? field["options"] : nil,
          "answer" => normalized_value
        }
      end
    end

    Result.new(valid?: errors.empty?, snapshot: snapshot, errors: errors)
  end

  private

  def normalize_answers_hash(raw)
    return {} unless raw.is_a?(Hash) || raw.is_a?(ActionController::Parameters)

    hash = raw.is_a?(ActionController::Parameters) ? raw.to_unsafe_h : raw
    hash.transform_keys(&:to_s)
  end

  def coerce_and_validate(field:, raw_value:, required:)
    label = field["label"].to_s
    field_type = field["field_type"].to_s

    case field_type
    when "yes_no"
      value = coerce_yes_no(raw_value)
      if value.nil?
        return [ nil, "#{label} is required" ] if required
        return [ nil, "#{label} must be Yes or No" ] if present_raw?(raw_value)
        return [ nil, nil ]
      end
      [ value, nil ]
    when "checkbox"
      # Checked even when answering isn't required (a scanned paper form): "garbage" isn't "No".
      unless checkbox_value?(raw_value)
        return [ nil, "#{label} must be checked or left unchecked" ]
      end
      checked = coerce_boolean(raw_value)
      if required && checked != true
        return [ nil, "#{label} must be checked" ]
      end
      [ checked == true, nil ]
    when "select"
      str = raw_value.to_s.strip
      if str.empty?
        return [ nil, "#{label} is required" ] if required
        return [ nil, nil ]
      end
      allowed = Array(field["options"]).map(&:to_s)
      unless allowed.include?(str)
        return [ nil, "#{label} must be one of the available options" ]
      end
      [ str, nil ]
    when "number"
      str = raw_value.to_s.strip
      if str.empty?
        return [ nil, "#{label} is required" ] if required
        return [ nil, nil ]
      end
      unless /\A-?\d+(?:\.\d+)?\z/.match?(str)
        return [ nil, "#{label} must be a valid number" ]
      end
      [ str.include?(".") ? str.to_f : str.to_i, nil ]
    when "date_month_year"
      str = raw_value.to_s.strip
      if str.empty?
        return [ nil, "#{label} is required" ] if required
        return [ nil, nil ]
      end
      unless MONTH_YEAR_REGEX.match?(str)
        return [ nil, "#{label} must be formatted as YYYY-MM" ]
      end
      [ str, nil ]
    when "textarea"
      str = raw_value.to_s.strip
      if str.empty?
        return [ nil, "#{label} is required" ] if required
        return [ nil, nil ]
      end
      if str.length > MAX_TEXTAREA_LENGTH
        return [ nil, "#{label} must be #{MAX_TEXTAREA_LENGTH} characters or fewer" ]
      end
      [ str, nil ]
    else
      str = raw_value.to_s.strip
      if str.empty?
        return [ nil, "#{label} is required" ] if required
        return [ nil, nil ]
      end
      if str.length > MAX_TEXT_LENGTH
        return [ nil, "#{label} must be #{MAX_TEXT_LENGTH} characters or fewer" ]
      end
      [ str, nil ]
    end
  end

  def present_raw?(raw_value)
    return false if raw_value.nil?
    return false if raw_value.is_a?(String) && raw_value.strip.empty?

    true
  end

  def coerce_yes_no(raw_value)
    case raw_value
    when true
      "yes"
    when false
      "no"
    when String
      cleaned = raw_value.strip.downcase
      return "yes" if %w[yes true 1].include?(cleaned)
      return "no" if %w[no false 0].include?(cleaned)

      nil
    else
      nil
    end
  end

  def checkbox_value?(raw_value)
    return true if [ true, false, nil ].include?(raw_value)
    return false unless raw_value.is_a?(String)

    %w[true 1 yes on false 0 no off].include?(raw_value.strip.downcase) || raw_value.strip.empty?
  end

  def coerce_boolean(raw_value)
    case raw_value
    when true
      true
    when false, nil
      false
    when String
      %w[true 1 yes on].include?(raw_value.strip.downcase)
    else
      false
    end
  end
end
