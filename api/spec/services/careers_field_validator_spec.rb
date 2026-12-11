require "rails_helper"

RSpec.describe CareersFieldValidator do
  def validate_single(field)
    errors = ActiveModel::Errors.new(ApplicationFormTemplate.new)
    normalized = described_class.normalize_fields([ field ])
    described_class.validate_fields(normalized, errors: errors, attribute: :fields_json)
    errors
  end

  it "accepts valid, compliant job screening fields of all allowed types" do
    fields = [
      { "key" => "chauffeur_license", "label" => "Valid Guam Chauffeur's License?", "field_type" => "yes_no", "required" => true },
      { "key" => "work_authorized", "label" => "Are you legally authorized to work in this territory?", "field_type" => "yes_no", "required" => true },
      { "key" => "shift_choice", "label" => "Preferred Shift", "field_type" => "select", "required" => true, "options" => [ "Day", "Night" ] },
      { "key" => "start_month", "label" => "Earliest Start Month", "field_type" => "date_month_year", "required" => false },
      { "key" => "years_driving", "label" => "Years of Commercial Driving Experience", "field_type" => "number", "required" => false },
      { "key" => "lifting_capable", "label" => "Able to lift 50 lbs with or without reasonable accommodation", "field_type" => "checkbox", "required" => true },
      { "key" => "warehouse_notes", "label" => "Prior Warehouse Experience", "field_type" => "textarea", "required" => false },
      { "key" => "referral_source", "label" => "How did you hear about this opening?", "field_type" => "text", "required" => false }
    ]

    errors = ActiveModel::Errors.new(ApplicationFormTemplate.new)
    described_class.validate_fields(fields, errors: errors, attribute: :fields_json)
    expect(errors).to be_empty
  end

  it "rejects unsupported field types including full date" do
    errors = validate_single(
      "key" => "available_on",
      "label" => "Exact Start Date",
      "field_type" => "date",
      "required" => true
    )
    expect(errors[:fields_json].join).to include("has a kind of answer we don't support")
  end

  it "rejects more than 25 fields" do
    fields = 26.times.map do |i|
      { "key" => "question_#{i}", "label" => "Question #{i}", "field_type" => "text", "required" => false }
    end

    errors = ActiveModel::Errors.new(ApplicationFormTemplate.new)
    described_class.validate_fields(fields, errors: errors, attribute: :fields_json)
    expect(errors[:fields_json].join).to include("at most 25 questions")
  end

  it "rejects duplicate field keys" do
    fields = [
      { "key" => "shift_pref", "label" => "First", "field_type" => "text", "required" => false },
      { "key" => "shift_pref", "label" => "Second", "field_type" => "text", "required" => false }
    ]

    errors = ActiveModel::Errors.new(ApplicationFormTemplate.new)
    described_class.validate_fields(fields, errors: errors, attribute: :fields_json)
    expect(errors[:fields_json].join).to include("clashes with another question")
  end

  describe "prohibited-field denylist" do
    prohibited_cases = {
      "SSN" => { "key" => "applicant_ssn", "label" => "Last 4 of SSN" },
      "Social Security Number" => { "key" => "tax_field", "label" => "Social Security Number" },
      "TIN" => { "key" => "tin_code", "label" => "Taxpayer Identification Number (TIN)" },
      "Date of Birth" => { "key" => "birth_info", "label" => "Date of Birth" },
      "DOB" => { "key" => "applicant_dob", "label" => "Enter DOB" },
      "Birthdate" => { "key" => "birthdate", "label" => "Your Birthdate" },
      "Age" => { "key" => "current_age", "label" => "What is your age?" },
      "Government ID" => { "key" => "gov_id", "label" => "Government ID Number" },
      "Driver's License Number" => { "key" => "dl_number", "label" => "Driver's License Number" },
      "Passport Number" => { "key" => "passport_num", "label" => "Passport Number" },
      "Alien Registration" => { "key" => "alien_reg", "label" => "Alien Registration Number" },
      "Green Card" => { "key" => "doc_status", "label" => "Green Card Number" },
      "Bank Account" => { "key" => "direct_deposit", "label" => "Bank Account Number" },
      "Routing Number" => { "key" => "bank_route", "label" => "Routing Number" },
      "Credit Card" => { "key" => "payment_info", "label" => "Credit Card Number" },
      "Race" => { "key" => "applicant_race", "label" => "Race" },
      "Ethnicity" => { "key" => "ethnicity_field", "label" => "Ethnicity" },
      "Religion" => { "key" => "religion_field", "label" => "Religion or Creed" },
      "Marital Status" => { "key" => "marital_status", "label" => "Marital Status" },
      "Pregnancy" => { "key" => "pregnancy_check", "label" => "Are you currently pregnant?" },
      "Disability" => { "key" => "disability_field", "label" => "Do you have a disability?" },
      "Medical History" => { "key" => "medical_history", "label" => "Medical History" },
      "Genetic Info" => { "key" => "genetic_info", "label" => "Genetic Information" },
      "Sexual Orientation" => { "key" => "sexual_orientation", "label" => "Sexual Orientation" },
      "National Origin" => { "key" => "national_origin", "label" => "National Origin" },
      "Citizenship Status" => { "key" => "citizenship_status", "label" => "Citizenship Status" },
      "Dotted S.S.N." => { "key" => "tax_code", "label" => "S.S.N." },
      "Concatenated socialsecuritynumber" => { "key" => "id_field", "label" => "socialsecuritynumber" },
      "CamelCase SocialSecurityNumber" => { "key" => "id_field", "label" => "SocialSecurityNumber" },
      "Concatenated dateofbirth" => { "key" => "info_field", "label" => "dateofbirth" },
      "Concatenated driverslicense" => { "key" => "id_field", "label" => "driverslicense" },
      "Fullwidth Unicode SSN" => { "key" => "id_field", "label" => "ＳＳＮ" },
      "Zero-width split SSN" => { "key" => "id_field", "label" => "S\u200BS\u200BN" },
      "Driver License #" => { "key" => "id_field", "label" => "Driver License #" },
      "DL#" => { "key" => "id_field", "label" => "DL#" },
      "Licence number" => { "key" => "id_field", "label" => "Licence number" },
      "Routing #" => { "key" => "payroll_field", "label" => "Routing #" },
      "Account #" => { "key" => "payroll_field", "label" => "Account #" },
      "Bank acct #" => { "key" => "payroll_field", "label" => "Bank acct #" },
      "What year were you born?" => { "key" => "year_field", "label" => "What year were you born?" },
      "Birth month and year" => { "key" => "birth_my", "label" => "Birth month and year" },
      "Birth year" => { "key" => "year_field", "label" => "Birth year" },
      "Year of birth" => { "key" => "year_field", "label" => "Year of birth" },
      "Year born" => { "key" => "year_field", "label" => "Year born" },
      "Sex" => { "key" => "demo_field", "label" => "Sex" },
      "Gender" => { "key" => "demo_field", "label" => "Gender" },
      "Male or female" => { "key" => "demo_field", "label" => "Male or female" },
      "Nationality" => { "key" => "demo_field", "label" => "Nationality" },
      "A-number" => { "key" => "doc_field", "label" => "A-number" },
      "Alien number" => { "key" => "doc_field", "label" => "Alien number" },
      "USCIS A#" => { "key" => "doc_field", "label" => "USCIS A#" },
      "Prohibited term in section" => { "key" => "normal_q", "label" => "Normal Question", "section" => "SSN Verification" },
      "Prohibited term in help_text" => { "key" => "normal_q", "label" => "Normal Question", "help_text" => "Enter your S.S.N. here" },
      "Prohibited term in select options" => { "key" => "choice_q", "label" => "Select One", "field_type" => "select", "options" => [ "Male or Female", "Other" ] }
    }

    prohibited_cases.each do |description, attrs|
      it "blocks prohibited field: #{description}" do
        errors = validate_single({ "field_type" => "text", "required" => false }.merge(attrs))
        expect(errors[:fields_json]).not_to be_empty
        expect(errors[:fields_json].join).to include("can't be asked")
      end
    end

    it "allows ordinary contact phrasing like 'Please provide a number where we can reach you'" do
      errors = validate_single(
        "key" => "callback_contact",
        "label" => "Please provide a number where we can reach you",
        "field_type" => "text",
        "required" => false
      )
      expect(errors).to be_empty
    end

    it "allows legitimate yes/no distributor screening 'Do you have a valid driver\\'s license?'" do
      errors = validate_single(
        "key" => "has_valid_drivers_license",
        "label" => "Do you have a valid driver's license?",
        "field_type" => "yes_no",
        "required" => true
      )
      expect(errors).to be_empty
    end

    it "still blocks license number/ID wording even on yes_no fields" do
      [
        "Driver License #",
        "DL#",
        "Do you have a driver's license number?",
        "Licence number"
      ].each do |label|
        errors = validate_single(
          "key" => "license_check",
          "label" => label,
          "field_type" => "yes_no",
          "required" => false
        )
        expect(errors[:fields_json]).not_to be_empty, "Expected yes_no '#{label}' to be blocked"
      end
    end

    it "blocks free-text, textarea, and number driver's license probes" do
      probes = [
        "Your driver's license",
        "Enter driver's license",
        "Driver's License (include state)",
        "Driver's license and expiration date"
      ]

      %w[text textarea number].each do |field_type|
        probes.each do |label|
          errors = validate_single(
            "key" => "driving_info",
            "label" => label,
            "field_type" => field_type,
            "required" => false
          )
          expect(errors[:fields_json]).not_to be_empty, "Expected #{field_type} '#{label}' to be blocked"
          expect(errors[:fields_json].join).to include("can't be asked")
        end
      end
    end
  end
end
