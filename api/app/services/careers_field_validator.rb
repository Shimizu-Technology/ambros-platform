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
      /\bs\s+s\s+n\b/i,
      /\bsocial\s+security\b/i,
      /\bsoc\s*sec\b/i,
      /\btaxpayer\s+(?:id|identification|number)\b/i,
      /\btax\s+(?:id|identification)\b/i,
      /\btin\b/i,
      /\bt\s+i\s+n\b/i,
      /\bitin\b/i,
      /\bein\b/i
    ],
    "date_of_birth_or_age" => [
      /\bdate\s+of\s+birth\b/i,
      /\bdob\b/i,
      /\bd\s+o\s+b\b/i,
      /\bbirth\s*date\b/i,
      /\bbirth\s*day\b/i,
      /\bbirth\s*year\b/i,
      /\bbirth\s+month(?:\s+and\s+year)?\b/i,
      /\byear\s+of\s+birth\b/i,
      /\byear(?:\s+\w+){0,3}\s+born\b/i,
      /\bborn\s+on\b/i,
      /\bhow\s+old\b/i,
      /\bage\b/i
    ],
    "government_id_or_immigration_number" => [
      /\bgovernment\s+id\b/i,
      /\bgov\s+id\b/i,
      /\bnational\s+id\b/i,
      /\bstate\s+id\b/i,
      /\bphoto\s+id\s*(?:number\b|no\b|num\b|#)/i,
      /\bid\s*(?:number\b|no\b|num\b|#)/i,
      /\bdriver(?:'s|s)?\s+licen[cs]e\s*(?:number\b|no\b|num\b|#)/i,
      /\blicen[cs]e\s*(?:number\b|no\b|num\b|#)/i,
      /\bdl\s*(?:number\b|no\b|num\b|#)/i,
      /\bd\s+l\s*(?:number\b|no\b|num\b|#)/i,
      /\bpassport\b/i,
      /\balien\s+(?:registration\b|number\b|no\b|num\b|#)/i,
      /\ba\s*#/i,
      /\bgreen\s+card\b/i,
      /\bvisa\s*(?:number\b|no\b|num\b|#)/i,
      /\bi\s*94\b/i,
      /\buscis\b/i,
      /\bnaturalization\b/i
    ],
    "financial_or_banking" => [
      /\bbank\s+(?:account|acct)\b/i,
      /\b(?:account|acct)\s*(?:number\b|no\b|num\b|#)/i,
      /\brouting\s*(?:number\b|no\b|num\b|#)/i,
      /\baba\s*(?:number\b|no\b|num\b|#)/i,
      /\biban\b/i,
      /\bswift\s+code\b/i,
      /\bcredit\s+card\b/i,
      /\bdebit\s+card\b/i,
      /\bcard\s*(?:number\b|no\b|num\b|#)/i,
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
      /\bsex\b/i,
      /\bsexual\s+orientation\b/i,
      /\bsexuality\b/i,
      /\bgender\b/i,
      /\bmale\s+or\s+female\b/i,
      /\bfemale\s+or\s+male\b/i,
      /\blgbt\b/i,
      /\btransgender\b/i,
      /\bnational\s+origin\b/i,
      /\bnationality\b/i,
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

  # Checked against raw NFKC + invisible-char-stripped text (before replacing `-` or `_` with spaces)
  # so hyphenated/underscored identifiers like "A-number" / "a_number" are caught without
  # false-positiving on ordinary prose like "Please provide a number where we can reach you".
  RAW_PROHIBITED_CATEGORIES = {
    "government_id_or_immigration_number" => [
      /\ba[-_]number\b/i
    ]
  }.freeze

  # Checked against separator-stripped compact text (alphanumerics + `#`) to defeat
  # concatenation and punctuation-splitting bypasses (e.g. "S.S.N.", "socialsecuritynumber",
  # "dateofbirth", "driverslicense").
  COMPACT_PROHIBITED_CATEGORIES = {
    "ssn_or_tin" => [
      /\Assn\z/,
      /socialsecurity/,
      /taxpayer(?:id|identification|number)/,
      /taxidentification/,
      /\A(?:tin|itin|ein)\z/
    ],
    "date_of_birth_or_age" => [
      /\Adob\z/,
      /dateofbirth/,
      /birthdate/,
      /birthday/,
      /birthyear/,
      /yearofbirth/,
      /birthmonthandyear/,
      /yearborn/,
      /whatyearwereyouborn/
    ],
    "government_id_or_immigration_number" => [
      /governmentid/,
      /nationalid/,
      /\Adrivers?licen[cs]e\z/,
      /drivers?licen[cs]e(?:number|no|num|#|id)/,
      /licen[cs]e(?:number|no|num|#)/,
      /\Adl(?:number|no|num|#)\z/,
      /passport/,
      /alienregistration/,
      /aliennumber/,
      /greencard/,
      /visanumber/,
      /uscis/,
      /naturalization/
    ],
    "financial_or_banking" => [
      /bankaccount/,
      /bankacct/,
      /accountnumber/,
      /account#/,
      /acctnumber/,
      /acct#/,
      /routingnumber/,
      /routing#/,
      /abanumber/,
      /swiftcode/,
      /creditcard/,
      /debitcard/,
      /cardnumber/
    ],
    "protected_class" => [
      /maritalstatus/,
      /medicalhistory/,
      /medicalcondition/,
      /healthcondition/,
      /sexualorientation/,
      /genderidentity/,
      /maleorfemale/,
      /femaleormale/,
      /nationalorigin/,
      /nationality/,
      /countryofbirth/,
      /countryoforigin/,
      /citizenshipstatus/,
      /immigrationstatus/,
      /geneticinfo/
    ]
  }.freeze

  # For non-yes_no fields (text, textarea, number, select, checkbox, date_month_year),
  # keep the broad driver's license block so free-text prompts cannot solicit license numbers,
  # states, or expiration dates. Only yes_no fields may ask "Do you have a valid driver's license?".
  NON_YES_NO_COMPACT_PROHIBITED_CATEGORIES = {
    "government_id_or_immigration_number" => [
      /drivers?licen[cs]e/
    ]
  }.freeze

  PROHIBITED_MESSAGES = {
    "ssn_or_tin" => "prohibited sensitive identifier (SSN/TIN)",
    "date_of_birth_or_age" => "prohibited date-of-birth or age question",
    "government_id_or_immigration_number" => "prohibited government ID, license number, passport, or immigration document number",
    "financial_or_banking" => "prohibited banking or payment card detail",
    "protected_class" => "prohibited protected-class or medical/citizenship question"
  }.freeze

  # A question with no key gets one made from its words (slice C1-HR): staff never type keys.
  # Keys already on the form, and reserved_keys (a job's template questions), are never reused,
  # so an existing question keeps its key and the answers stored under it.
  def self.normalize_fields(raw_fields, reserved_keys: [])
    return raw_fields unless raw_fields.is_a?(Array)

    taken = reserved_keys.map(&:to_s).to_set
    raw_fields.each do |entry|
      taken << entry.transform_keys(&:to_s)["key"].to_s.strip.downcase if entry.is_a?(Hash)
    end

    raw_fields.map do |entry|
      next entry unless entry.is_a?(Hash)

      stringified = entry.transform_keys(&:to_s)
      key = stringified["key"].to_s.strip.downcase
      key = generate_key(stringified["label"], taken) if key.empty?
      normalized = {
        "key" => key,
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

  # "Do you have a valid driver's license?" -> "do_you_have_a_valid_driver_s_license": always a
  # valid KEY_FORMAT key, unique among `taken` (which it joins).
  def self.generate_key(label, taken)
    base = I18n.transliterate(label.to_s).downcase.gsub(/[^a-z0-9]+/, "_").gsub(/\A_+|_+\z/, "")
    base = "question_#{base}" unless base.match?(/\A[a-z]/)
    base = base.first(56).sub(/_+\z/, "")
    key = base
    suffix = 1
    while taken.include?(key)
      suffix += 1
      key = "#{base}_#{suffix}"
    end
    taken << key
    key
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

      prohibited_category = detect_prohibited_category(
        key: key,
        label: label,
        field_type: field_type,
        help_text: help_text,
        section: section,
        options: options
      )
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

  def self.detect_prohibited_category(key:, label:, field_type: nil, help_text: "", section: "", options: nil)
    raw_inputs = [ key, label, help_text, section ]
    if options.is_a?(Array)
      options.each { |opt| raw_inputs << opt.to_s }
    end

    sanitized_samples = raw_inputs.map { |val| sanitize_unicode(val) }.reject(&:empty?)
    word_samples = sanitized_samples.map { |val| normalize_for_match(val) }.reject(&:empty?)
    compact_samples = sanitized_samples.map { |val| compact_for_match(val) }.reject(&:empty?)

    match =
      match_categories(RAW_PROHIBITED_CATEGORIES, sanitized_samples) ||
      match_categories(PROHIBITED_CATEGORIES, word_samples) ||
      match_categories(COMPACT_PROHIBITED_CATEGORIES, compact_samples)
    return match if match

    if field_type.to_s.strip.downcase != "yes_no"
      match_categories(NON_YES_NO_COMPACT_PROHIBITED_CATEGORIES, compact_samples)
    end
  end

  def self.match_categories(category_map, samples)
    category_map.each do |category, patterns|
      patterns.each do |pattern|
        return category if samples.any? { |sample| pattern.match?(sample) }
      end
    end

    nil
  end

  def self.sanitize_unicode(text)
    text.to_s.unicode_normalize(:nfkc).gsub(/\p{Cf}+/, "").strip
  end

  def self.normalize_for_match(text)
    sanitize_unicode(text)
      .gsub(/([a-z])([A-Z])/, '\1 \2')
      .downcase
      .gsub(/[_\-\/\.]+/, " ")
      .gsub(/[^a-z0-9'\s#]+/, " ")
      .gsub(/\s+/, " ")
      .strip
  end

  def self.compact_for_match(text)
    sanitize_unicode(text).downcase.gsub(/[^a-z0-9#]+/, "")
  end
end
