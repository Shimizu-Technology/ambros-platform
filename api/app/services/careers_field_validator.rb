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
      /\bimmigration\s+status\b/i,
      # 22 GCA §5201(a), (c): "honorably discharged veteran and military status" (LC-17).
      /\bveterans?\b/i,
      /\bmilitary\s+(?:status|service|history|record|branch|discharge|background|experience)\b/i,
      /\bdischarge\s+(?:type|status|papers?)\b/i,
      /\btype\s+of\s+discharge\b/i,
      /\b(?:honorabl[ey]|dishonorabl[ey])\s+discharged?\b/i,
      /\bdd\s*214\b/i,
      /\bservice\s+branch\b/i,
      /\bbranch\s+of\s+(?:the\s+)?(?:service|military|armed\s+forces)\b/i,
      /\barmed\s+forces\b/i,
      /\bnational\s+guard\b/i,
      /\bactive\s+duty\b/i,
      /\breserv(?:e|es|ist|ists)\s+(?:status|duty|member|unit|service)\b/i,
      /\bmilitary\s+reserves?\b/i,
      # Current service or membership, however it's asked.
      /\b(?:serve|served|serving|enlisted|stationed|deployed|drilling)\s+(?:in|with)\s+(?:the\s+guard\b|(?:the\s+)?(?:military|army|navy|air\s+force|marines?|marine\s+corps|coast\s+guard|space\s+force|national\s+guard|reserves?|armed\s+forces))\b/i,
      /\b(?:are|were)\s+you\s+(?:currently\s+|now\s+|ever\s+|still\s+)?(?:in|a\s+member\s+of)\s+(?:the\s+guard\b|(?:the\s+)?(?:military|army|navy|air\s+force|marines?|marine\s+corps|coast\s+guard|space\s+force|national\s+guard|reserves?|armed\s+forces))\b/i,
      /\b(?:currently|now)\s+(?:serving|enlisted|on\s+active\s+duty)\b/i,
      /\bactive\s+(?:military|duty)\b/i,
      /\bservice\s*members?\b/i,
      /\b(?:upcoming|military|overseas)\s+deployments?\b/i,
      # "Did you serve?" asks about military service unless it's plainly about serving customers or a job.
      /\b(?:did|do)\s+you\s+(?:ever\s+|still\s+|currently\s+)?serve\b(?!\s+(?:as\b|(?:any\s+)?time\b|customers?|guests?|clients?|patrons?|the\s+public|alcohol|beer|wine|liquor|spirits|drinks?|beverages?|food|meals|tables|in\s+(?:a|an)\s+(?:bar|restaurant|hotel|store|shop|club|kitchen|cafe|retail|warehouse)))/i,
      /\breservists?\b/i,
      /\benlistment\b/i,
      /\b(?:you|ever)\s+enlisted\b/i,
      /\bmilitary\s+(?:member|personnel|obligations?|commitments?|duty|deployments?|orders|leave)\b/i,
      /\bserved\s+in\s+the\s+(?:military|army|navy|air\s+force|marines?|marine\s+corps|coast\s+guard|space\s+force|reserves?)\b/i,
      # "Have you served?" asks about military service unless it's plainly about serving customers.
      /\bhave\s+you\s+(?:ever\s+)?served\b(?!\s+(?:as\b|(?:any\s+)?time\b|customers?|guests?|clients?|patrons?|the\s+public|alcohol|beer|wine|liquor|spirits|drinks?|beverages?|food|meals|tables|in\s+(?:a|an)\s+(?:bar|restaurant|hotel|store|shop|club|kitchen|cafe|retail|warehouse)))/i
    ],
    # 22 GCA §6102: no criminal-history question (or police or court clearance) before a conditional
    # job offer, and never about arrests or sealed or dismissed cases (LC-17).
    "criminal_history" => [
      /\bcriminal\b/i,
      /\bcrimes?\b/i,
      /\bconvict(?:ed|ion|ions|s)?\b/i,
      /\barrest(?:ed|s)?\b/i,
      /\bfelon(?:y|ies|s)?\b/i,
      /\bmisdemeanou?rs?\b/i,
      /\boffen[cs]es?\b/i,
      /\bpolice\s+(?:clearance|record|report)s?\b/i,
      /\bcourt\s+(?:clearance|record)s?\b/i,
      /\bbackground\s+(?:check|screening|investigation)s?\b/i,
      /\bpending\s+(?:criminal\s+|court\s+)?(?:charges?|cases?)\b/i,
      /\bcharged\s+with\b/i,
      /\b(?:found|pleaded|pled)\s+guilty\b/i,
      /\bno\s+contest\b/i,
      /\bnolo\s+contendere\b/i,
      /\bexpunged\b/i,
      /\bsealed\s+(?:record|case)s?\b/i,
      /\bjail\b/i,
      /\bprison\b/i,
      /\bincarcerat(?:ed|ion)\b/i,
      # "Probation" is a criminal sentence; a new hire's "probation period" isn't.
      /\bprobation\b(?!\s+period)/i,
      /\bparole\b/i,
      /\bdui\b/i,
      /\bdwi\b/i,
      # "Served time" means a jail or prison sentence, not military service or time in a job.
      /\bserved\s+(?:any\s+)?time\b/i,
      /\bsentenc(?:ed|ing)\b/i,
      # A warrant for someone's arrest or a search; "warrants a raise" is left alone.
      /\b(?:outstanding|arrest|bench|active|open|pending|search)\s+warrants?\b/i,
      /\b(?:any|a)\s+warrants?\s+(?:out\b|for\b|against\b|issued\b)/i,
      /\bwarrants?\s+(?:out\s+)?(?:for|against)\s+(?:you|your)\b/i
    ],
    # 22 GCA §5201(h): credit history only where it's substantially related to the job, with
    # disclosure and written consent first (LC-17).
    "credit_history" => [
      /\bcredit\s+(?:history|report|score|check|rating|record)s?\b/i,
      /\bfico\b/i,
      /\bbankrupt(?:cy|cies)?\b/i,
      /\bdebts?\b/i,
      /\bliens?\b/i,
      /\bgarnish(?:ed|ment|ments)?\b/i,
      /\bforeclos(?:ed|ure|ures)\b/i,
      /\bcollections?\s+agenc(?:y|ies)\b/i,
      /\b(?:defaulted|default)\s+on\s+(?:a\s+)?loans?\b/i
    ],
    # 22 GCA §3501(b), (d): never ask for a username, password or other account details for social
    # media or a personal email account (LC-17).
    "account_credentials" => [
      /\bpass\s*words?\b/i,
      /\bpass\s*codes?\b/i,
      /\bpass\s*phrases?\b/i,
      /\blog\s*ins?\b/i,
      /\bsign\s*in\s+(?:details|info|information|credentials|passwords?)\b/i,
      /\bsign\s*in\s+with\s+(?:your\s+)?(?:facebook|google|instagram|tik\s*tok|twitter|snap\s*chat|linked\s*in|social\s+media|e\s*mail|gmail|yahoo|outlook)\b/i,
      /\b(?:login|log\s*in|account|social\s+media|e\s*mail)\s+credentials\b/i,
      /\baccount\s+access\b/i,
      /\baccess\s+to\s+your\s+(?:own\s+|personal\s+)?(?:e\s*mail|facebook|instagram|tik\s*tok|twitter|snap\s*chat|linked\s*in|social\s+media)/i,
      /\b(?:user\s*names?|handles?)\s+and\s+pass\s*words?\b/i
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
      /geneticinfo/,
      /veteran/,
      /militarystatus/,
      /militaryservice/,
      /dd214/,
      /honorablydischarged/,
      /nationalguard/,
      /armedforces/,
      /reservist/,
      /servinginthemilitary/
    ],
    "criminal_history" => [
      /criminal/,
      /convict/,
      /felon/,
      /misdemean/,
      /policeclearance/,
      /courtclearance/,
      /backgroundcheck/,
      /pendingcharge/
    ],
    "credit_history" => [
      /credithistory/,
      /creditreport/,
      /creditscore/,
      /creditcheck/,
      /bankrupt/,
      /garnish/
    ],
    "account_credentials" => [
      /password/,
      /passcode/,
      /(?:facebook|instagram|tiktok|twitter|snapchat|linkedin|socialmedia|email)login/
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

  # Plain words for HR staff (slice C1-HR): "We never ask applicants ...".
  PROHIBITED_MESSAGES = {
    "ssn_or_tin" => "for a Social Security or tax number",
    "date_of_birth_or_age" => "for their birth date or age",
    "government_id_or_immigration_number" => "for an ID, license, passport or immigration document number",
    "financial_or_banking" => "for bank or card details",
    "protected_class" => "about race, sex, religion, health, family, citizenship, military or veteran status or other protected traits"
  }.freeze

  # The question kinds a builder could be asked for that are never allowed, whatever their words
  # (LC-17). Checked before the general "kind we don't support" message, so staff see why.
  DENIED_FIELD_TYPES = {
    "criminal_history" => "criminal_history",
    "criminal_record" => "criminal_history",
    "background_check" => "criminal_history",
    "police_clearance" => "criminal_history",
    "court_clearance" => "criminal_history",
    "conviction" => "criminal_history",
    "credit_check" => "credit_history",
    "credit_history" => "credit_history",
    "credit_report" => "credit_history",
    "social_media_login" => "account_credentials",
    "account_login" => "account_credentials",
    "password" => "account_credentials"
  }.freeze

  # Categories that come straight from a Guam statute get its own sentence, in place of the
  # "we never ask applicants ..." one (LC-17).
  LEGAL_REFUSALS = {
    "criminal_history" => "Guam law (22 GCA §6102) doesn't allow criminal-history questions before a conditional job offer.",
    "credit_history" => "Guam law (22 GCA §5201(h)) limits credit checks to certain jobs, with written consent. Ask HR.",
    "account_credentials" => "Guam law (22 GCA §3501) doesn't allow asking for a social media or personal email password or login. " \
                             "Asking for a public profile link or handle is fine."
  }.freeze

  # A question with no key gets one made from its words (slice C1-HR): staff never type keys.
  # Keys already on the form, and reserved_keys (a job's template questions, or a form's attached
  # jobs' own questions), are never reused, so an existing question keeps its key and the answers
  # stored under it. `prefix` marks a job's own questions ("job_...") so they can't take a key a
  # form question will want later.
  #
  # retired_keys are the keys the questions had before this save. One no longer on the form (its
  # question was removed, or changed to another kind of answer and so sent without a key) isn't
  # handed to a new question in the same save. Across saves, a page opened before a change is
  # refused at submit by JobPosting#form_version.
  def self.normalize_fields(raw_fields, reserved_keys: [], prefix: nil, retired_keys: [])
    return raw_fields unless raw_fields.is_a?(Array)
    # Far too many questions is refused by validate_fields; making keys for them first is wasted
    # (and grows with the square of the count).
    return raw_fields if raw_fields.length > MAX_FIELDS

    taken = (reserved_keys + retired_keys).map(&:to_s).to_set
    raw_fields.each do |entry|
      taken << entry.transform_keys(&:to_s)["key"].to_s.strip.downcase if entry.is_a?(Hash)
    end

    raw_fields.map do |entry|
      next entry unless entry.is_a?(Hash)

      stringified = entry.transform_keys(&:to_s)
      key = stringified["key"].to_s.strip.downcase
      key = "" if key.present? && only_key_refused?(stringified, key)
      key = generate_key(stringified["label"], taken, prefix: prefix) if key.empty?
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

  # A question saved before LC-17 keeps its key when staff change its words, and the key still
  # carries the old words ("what_is_your_credit_score"). When the key is now the only thing refused,
  # the question gets a fresh key from its new words. The old key stays retired (never handed out
  # again), and answers already given keep their own copy of the old key and words.
  def self.only_key_refused?(field, key)
    return false if detect_prohibited_category(key: key, label: "", field_type: field["field_type"].to_s).nil?

    detect_prohibited_category(
      key: "", label: field["label"].to_s.strip, field_type: field["field_type"].to_s,
      help_text: field["help_text"].to_s.strip, section: field["section"].to_s.strip, options: field["options"]
    ).nil?
  end

  # "Do you have a valid driver's license?" -> "do_you_have_a_valid_driver_s_license": always a
  # valid KEY_FORMAT key, unique among `taken` (which it joins).
  # A one-letter or number-first label ("A", "123 Shift?") gets "question_" in front, and a job's
  # own questions get "job_".
  def self.generate_key(label, taken, prefix: nil)
    base = I18n.transliterate(label.to_s).downcase.gsub(/[^a-z0-9]+/, "_").gsub(/\A_+|_+\z/, "")
    base = base.presence || "question"
    base = "question_#{base}" unless base.match?(/\A[a-z][a-z0-9_]/)
    base = "#{prefix}#{base}" if prefix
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

  # Every message names the question by its words (or, with none yet, its number) so HR staff
  # can find it; the admin shows these sentences as they are (slice C1-HR).
  #
  # check_prohibited: false skips the not-allowed-question checks, for a save that doesn't touch the
  # questions (closing a job, renaming a form). A question that a newer rule refuses stays where it
  # is, flagged on the screen (flagged_questions), until staff change or remove it.
  def self.validate_fields(fields, errors:, attribute:, reserved_keys: [], max_total: MAX_FIELDS, check_prohibited: true)
    unless fields.is_a?(Array)
      errors.add(attribute, "The questions aren't set up right. Reload the page and try again.")
      return
    end

    if fields.length + reserved_keys.length > max_total
      errors.add(attribute, "An application can have at most #{max_total} questions, counting the form's own.")
      return
    end

    seen_keys = reserved_keys.map(&:to_s).to_set

    fields.each_with_index do |field, index|
      unless field.is_a?(Hash)
        errors.add(attribute, "Question #{index + 1} isn't set up right. Remove it and add it again.")
        next
      end

      stringified = field.transform_keys(&:to_s)
      key = stringified["key"].to_s.strip
      label = stringified["label"].to_s.strip
      field_type = stringified["field_type"].to_s.strip
      help_text = stringified["help_text"].to_s.strip
      section = stringified["section"].to_s.strip
      options = stringified["options"]
      subject = question_subject(label, index)

      unknown = stringified.keys - ALLOWED_FIELD_KEYS
      if unknown.any?
        errors.add(attribute, "#{subject} has settings we don't recognize. Remove it and add it again.")
        next
      end

      unless KEY_FORMAT.match?(key)
        errors.add(attribute, "#{subject} isn't set up right. Remove it and add it again.")
      end

      if key.present? && !seen_keys.add?(key)
        errors.add(attribute, "#{subject} clashes with another question on this application. " \
                              "Change its words, or remove one of them.")
      end

      if label.blank?
        errors.add(attribute, "#{subject} needs words.")
      elsif label.length > MAX_LABEL_LENGTH
        errors.add(attribute, "#{subject} is too long. Keep it under #{MAX_LABEL_LENGTH} characters.")
      end

      denied_category = DENIED_FIELD_TYPES[field_type.downcase]
      if denied_category
        errors.add(attribute, refusal_message(subject, denied_category)) if check_prohibited
      elsif !ALLOWED_FIELD_TYPES.include?(field_type)
        errors.add(attribute, "#{subject} has a kind of answer we don't support. Pick another kind.")
      end

      if help_text.length > MAX_HELP_TEXT_LENGTH
        errors.add(attribute, "The help under #{subject.downcase_first} is too long. Keep it under #{MAX_HELP_TEXT_LENGTH} characters.")
      end

      if section.length > MAX_SECTION_LENGTH
        errors.add(attribute, "The section name for #{subject.downcase_first} is too long. Keep it under #{MAX_SECTION_LENGTH} characters.")
      end

      if field_type == "select"
        validate_select_options(options, subject: subject, attribute: attribute, errors: errors)
      elsif options.present?
        errors.add(attribute, "#{subject} has choices, but only \"Pick one from a list\" questions can.")
      end

      next if !check_prohibited || denied_category

      prohibited_category = detect_prohibited_category(
        key: key,
        label: label,
        field_type: field_type,
        help_text: help_text,
        section: section,
        options: options
      )
      errors.add(attribute, refusal_message(subject, prohibited_category)) if prohibited_category
    end
  end

  def self.refusal_message(subject, category)
    if LEGAL_REFUSALS.key?(category)
      "#{subject} can't be asked. #{LEGAL_REFUSALS.fetch(category)} Change or remove it."
    else
      "#{subject} can't be asked: we never ask applicants #{PROHIBITED_MESSAGES.fetch(category)}. Change or remove it."
    end
  end

  # The stored questions that aren't allowed under today's rules (LC-17): saved before a rule was
  # added, so they're shown to staff to fix, never changed for them. [{ key, label, reason }].
  def self.flagged_questions(fields)
    return [] unless fields.is_a?(Array)

    fields.each_with_index.filter_map do |field, index|
      category = flagged_category(field)
      next unless category

      stringified = field.transform_keys(&:to_s)
      label = stringified["label"].to_s.strip
      { key: stringified["key"].to_s, label: label, reason: refusal_message(question_subject(label, index), category) }
    end
  end

  # The questions applicants may see: a flagged one (above) is left out of the apply page, the
  # printable application and the answers checked at submit, until staff change it.
  def self.servable(fields)
    Array(fields).reject { |field| flagged_category(field) }
  end

  # The refused category of one stored question, or nil.
  def self.flagged_category(field)
    return nil unless field.is_a?(Hash)

    stringified = field.transform_keys(&:to_s)
    field_type = stringified["field_type"].to_s.strip
    DENIED_FIELD_TYPES[field_type.downcase] || detect_prohibited_category(
      key: stringified["key"].to_s.strip,
      label: stringified["label"].to_s.strip,
      field_type: field_type,
      help_text: stringified["help_text"].to_s.strip,
      section: stringified["section"].to_s.strip,
      options: stringified["options"]
    )
  end

  QUESTION_ATTRIBUTES = %i[fields_json custom_fields_json].freeze

  # The keys of a stored question list (nil or anything else: none).
  def self.keys_of(fields)
    return [] unless fields.is_a?(Array)

    fields.filter_map { |f| f.is_a?(Hash) ? (f["key"] || f[:key]).to_s.presence : nil }
  end

  # A record's errors as one message: question problems are already whole sentences ("The
  # question "Can you drive?" needs ..."), so they aren't prefixed with "Fields json".
  def self.error_sentence(errors)
    errors.map { |e| QUESTION_ATTRIBUTES.include?(e.attribute) ? e.message : e.full_message }
          .uniq.map { |m| m.end_with?(".") ? m : "#{m}." }.join(" ")
  end

  # "The question "Can you drive?"" or, before it has words, "Question 3".
  def self.question_subject(label, index)
    label.present? ? "The question \"#{label.first(80)}\"" : "Question #{index + 1}"
  end

  def self.validate_select_options(options, subject:, attribute:, errors:)
    unless options.is_a?(Array) && options.any?
      errors.add(attribute, "#{subject} needs at least one choice.")
      return
    end

    if options.length > MAX_OPTIONS
      errors.add(attribute, "#{subject} can have at most #{MAX_OPTIONS} choices.")
      return
    end

    normalized = options.map { |o| o.to_s.strip }
    if normalized.any?(&:empty?) || normalized.any? { |o| o.length > MAX_OPTION_LENGTH }
      errors.add(attribute, "Every choice for #{subject.downcase_first} needs words, up to #{MAX_OPTION_LENGTH} characters.")
    end

    if normalized.map(&:downcase).uniq.length != normalized.length
      errors.add(attribute, "#{subject} lists the same choice twice.")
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
