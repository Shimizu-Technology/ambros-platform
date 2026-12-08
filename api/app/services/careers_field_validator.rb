class CareersFieldValidator
  ALLOWED_FIELD_TYPES = %w[text textarea select checkbox yes_no number date_month_year].freeze
  ALLOWED_FIELD_KEYS = %w[key label field_type required help_text options section].freeze
  KEY_FORMAT = /\A[a-z][a-z0-9_]{1,63}\z/
  MAX_FIELDS = 25
  MAX_LABEL_LENGTH = 160
  MAX_HELP_TEXT_LENGTH = 300
  MAX_SECTION_LENGTH = 80
  MAX_OPTIONS = 30
  MAX_OPTION_LENGTH = 100

  PROHIBITED_CATEGORIES = {
    "ssn_or_tin" => [
      /\bssn\b/i,
      /\bsocial\s+security\b/i,
      /\bsoc\s*sec\b/i,
      /\btaxpayer\s+(?:id|identification|number)\b/i,
      /\btax\s+(?:id|identification)\b/i,
      /\btin\b/i,
      /\bitin\b/i,
      /\bein\b/i
    ],
    "date_of_birth_or_age" => [
      /\bdate\s+of\s+birth\b/i,
      /\bdob\b/i,
      /\bbirth\s*date\b/i,
      /\bbirth\s*day\b/i,
      /\byear\s+of\s+birth\b/i,
      /\bborn\s+on\b/i,
      /\bhow\s+old\b/i,
      /\bage\b/i
    ],
    "government_id_or_immigration_number" => [
      /\bgovernment\s+id\b/i,
      /\bgov\s+id\b/i,
      /\bnational\s+id\b/i,
      /\bstate\s+id\b/i,
      /\bphoto\s+id\s+number\b/i,
      /\bid\s+number\b/i,
      /\bdriver(?:'s|s)?\s+license\s+(?:number|no|num|#)\b/i,
      /\blicense\s+(?:number|no|num|#)\b/i,
      /\bdl\s*(?:number|no|num|#)\b/i,
      /\bpassport\b/i,
      /\balien\s+registration\b/i,
      /\ba\s+number\b/i,
      /\bgreen\s+card\b/i,
      /\bvisa\s+number\b/i,
      /\bi\s*94\b/i,
      /\buscis\b/i,
      /\bnaturalization\b/i
    ],
    "financial_or_banking" => [
      /\bbank\s+account\b/i,
      /\baccount\s+number\b/i,
      /\brouting\s+(?:number|no|num)\b/i,
      /\baba\s+number\b/i,
      /\biban\b/i,
      /\bswift\s+code\b/i,
      /\bcredit\s+card\b/i,
      /\bdebit\s+card\b/i,
      /\bcard\s+number\b/i,
      /\bcvv\b/i,
      /\bcvc\b/i
    ],
    "protected_class" => [
      /\brace\b/i,
      /\bracial\b/i,
      /\bethnicity\b/i,
      /\bethnic\b/i,
      /\bskin\s+color\b/i,
      /\breligion\b/i,
      /\breligious\b/i,
      /\bcreed\b/i,
      /\bdenomination\b/i,
      /\bchurch\b/i,
      /\bmarital\s+status\b/i,
      /\bmarried\b/i,
      /\bspouse\b/i,
      /\bdivorced\b/i,
      /\bmaiden\s+name\b/i,
      /\bpregnant\b/i,
      /\bpregnancy\b/i,
      /\bmaternity\b/i,
      /\bfamily\s+planning\b/i,
      /\bchildbearing\b/i,
      /\bnumber\s+of\s+children\b/i,
      /\bdisability\b/i,
      /\bdisabled\b/i,
      /\bhandicap\b/i,
      /\bimpairment\b/i,
      /\bmedical\s+history\b/i,
      /\bmedical\s+condition\b/i,
      /\bhealth\s+condition\b/i,
      /\bdiagnosis\b/i,
      /\bmedication\b/i,
      /\bprescription\b/i,
      /\bworkers\s+comp(?:ensation)?\b/i,
      /\bmental\s+health\b/i,
      /\bhiv\b/i,
      /\baids\b/i,
      /\bgenetic\b/i,
      /\bfamily\s+medical\b/i,
      /\bdna\b/i,
      /\bsexual\s+orientation\b/i,
      /\bsexuality\b/i,
      /\bgender\s+identity\b/i,
      /\blgbt\b/i,
      /\btransgender\b/i,
      /\bnational\s+origin\b/i,
      /\bcountry\s+of\s+(?:birth|origin)\b/i,
      /\bancestry\b/i,
      /\bnative\s+language\b/i,
      /\bcitizenship\s+status\b/i,
      /\bcitizenship\b/i,
      /\bu\s*s\s+citizen\b/i,
      /\bcitizen\s+of\b/i,
      /\bimmigration\s+status\b/i
    ]
  }.freeze

  PROHIBITED_MESSAGES = {
    "ssn_or_tin" => "prohibited sensitive identifier (SSN/TIN)",
    "date_of_birth_or_age" => "prohibited date-of-birth or age question",
    "government_id_or_immigration_number" => "prohibited government ID, license number, passport, or immigration document number",
    "financial_or_banking" => "prohibited banking or payment card detail",
    "protected_class" => "prohibited protected-class or medical/citizenship question"
  }.freeze

  def self.normalize_fields(raw_fields)
    return raw_fields unless raw_fields.is_a?(Array)

    raw_fields.map do |entry|
      next entry unless entry.is_a?(Hash)

      stringified = entry.transform_keys(&:to_s)
      normalized = {
        "key" => stringified["key"].to_s.strip.downcase,
        "label" => stringified["label"].to_s.strip,
        "field_type" => stringified["field_type"].to_s.strip.downcase,
        "required" => ActiveModel::Type::Boolean.new.cast(stringified["required"]) == true
      }

      help_text = stringified["help_text"].to_s.strip
      normalized["help_text"] = help_text if help_text.present?

      section = stringified["section"].to_s.strip
      normalized["section"] = section if section.present?

      if stringified.key?("options") && stringified["options"].is_a?(Array)
        normalized["options"] = stringified["options"].map { |opt| opt.to_s.strip }.reject(&:empty?)
      end

      unknown_keys = stringified.keys - ALLOWED_FIELD_KEYS
      unknown_keys.each { |k| normalized[k] = stringified[k] }

      normalized
    end
  end

  def self.validate_fields(fields, errors:, attribute:, reserved_keys: [], max_total: MAX_FIELDS)
    unless fields.is_a?(Array)
      errors.add(attribute, "must be an array of field definitions")
      return
    end

    if fields.length + reserved_keys.length > max_total
      errors.add(attribute, "cannot exceed #{max_total} total application fields")
      return
    end

    seen_keys = reserved_keys.map(&:to_s).to_set

    fields.each_with_index do |field, index|
      prefix = "field ##{index + 1}"

      unless field.is_a?(Hash)
        errors.add(attribute, "#{prefix} must be a JSON object")
        next
      end

      stringified = field.transform_keys(&:to_s)
      unknown = stringified.keys - ALLOWED_FIELD_KEYS
      if unknown.any?
        errors.add(attribute, "#{prefix} contains unsupported properties: #{unknown.join(', ')}")
        next
      end

      key = stringified["key"].to_s.strip
      label = stringified["label"].to_s.strip
      field_type = stringified["field_type"].to_s.strip
      help_text = stringified["help_text"].to_s.strip
      section = stringified["section"].to_s.strip
      options = stringified["options"]

      unless KEY_FORMAT.match?(key)
        errors.add(attribute, "#{prefix} key '#{key}' must start with a letter and use lowercase letters, digits, or underscores (2-64 chars)")
      end

      if key.present? && !seen_keys.add?(key)
        errors.add(attribute, "#{prefix} key '#{key}' must be unique across the application form")
      end

      if label.blank? || label.length > MAX_LABEL_LENGTH
        errors.add(attribute, "#{prefix} label must be between 1 and #{MAX_LABEL_LENGTH} characters")
      end

      unless ALLOWED_FIELD_TYPES.include?(field_type)
        errors.add(attribute, "#{prefix} field_type '#{field_type}' is not supported (allowed: #{ALLOWED_FIELD_TYPES.join(', ')})")
      end

      if help_text.length > MAX_HELP_TEXT_LENGTH
        errors.add(attribute, "#{prefix} help_text cannot exceed #{MAX_HELP_TEXT_LENGTH} characters")
      end

      if section.length > MAX_SECTION_LENGTH
        errors.add(attribute, "#{prefix} section cannot exceed #{MAX_SECTION_LENGTH} characters")
      end

      if field_type == "select"
        validate_select_options(options, prefix: prefix, attribute: attribute, errors: errors)
      elsif options.present?
        errors.add(attribute, "#{prefix} options are only allowed for select fields")
      end

      prohibited_category = detect_prohibited_category(key: key, label: label, help_text: help_text, options: options)
      if prohibited_category
        errors.add(
          attribute,
          "#{prefix} ('#{label.presence || key}') is not allowed: #{PROHIBITED_MESSAGES.fetch(prohibited_category)}"
        )
      end
    end
  end

  def self.validate_select_options(options, prefix:, attribute:, errors:)
    unless options.is_a?(Array) && options.any?
      errors.add(attribute, "#{prefix} select fields require at least one option")
      return
    end

    if options.length > MAX_OPTIONS
      errors.add(attribute, "#{prefix} cannot exceed #{MAX_OPTIONS} select options")
      return
    end

    normalized = options.map { |o| o.to_s.strip }
    if normalized.any?(&:empty?) || normalized.any? { |o| o.length > MAX_OPTION_LENGTH }
      errors.add(attribute, "#{prefix} select options must be non-empty strings up to #{MAX_OPTION_LENGTH} characters")
    end

    if normalized.map(&:downcase).uniq.length != normalized.length
      errors.add(attribute, "#{prefix} select options must be unique")
    end
  end

  def self.detect_prohibited_category(key:, label:, help_text: "", options: nil)
    samples = [
      normalize_for_match(key),
      normalize_for_match(label),
      normalize_for_match(help_text)
    ]

    if options.is_a?(Array)
      options.each { |opt| samples << normalize_for_match(opt.to_s) }
    end

    PROHIBITED_CATEGORIES.each do |category, patterns|
      patterns.each do |pattern|
        return category if samples.any? { |sample| sample.present? && pattern.match?(sample) }
      end
    end

    nil
  end

  def self.normalize_for_match(text)
    text.to_s.downcase.gsub(/[_\-\/\.]+/, " ").gsub(/[^a-z0-9'\s#]+/, " ").gsub(/\s+/, " ").strip
  end
end
