require "rails_helper"

# LC-17: the application form builder refuses criminal-history (22 GCA §6102), credit-history
# (§5201(h)), social media or email login and password (§3501) and military or veteran status (§5201(a), (c)) questions, by
# kind of answer and by words, however they're phrased. Questions saved before these rules are
# flagged for staff, never changed for them.
RSpec.describe "Application questions Guam law doesn't allow (LC-17)", type: :request do
  def errors_for(label, field_type: "yes_no", help_text: nil, options: nil, key: nil)
    field = { "label" => label, "field_type" => field_type, "required" => false }
    field["key"] = key if key
    field["help_text"] = help_text if help_text
    field["options"] = options if options
    errors = ActiveModel::Errors.new(ApplicationFormTemplate.new)
    CareersFieldValidator.validate_fields(CareersFieldValidator.normalize_fields([ field ]), errors: errors, attribute: :fields_json)
    errors[:fields_json]
  end

  CRIMINAL = [
    "Have you ever been convicted of a crime?",
    "Have you EVER been CONVICTED?",
    "Any felony or misdemeanor convictions?",
    "Have you been arrested in the last 7 years?",
    "Do you have a criminal record?",
    "Please attach your police clearance",
    "Court clearance (required)",
    "Do you consent to a background check?",
    "Are there any pending charges against you?",
    "Are you currently on probation or parole?",
    "Have you ever served time in jail or prison?",
    "Have you ever pleaded guilty or no contest?",
    "Any DUI in the last 5 years?",
    "Have you been charged with any offense?",
    "Have you ever served time?",
    "Have you served any time?",
    "Have you ever been sentenced?",
    "Sentencing date, if any",
    "Do you have any outstanding warrants?",
    "Is there a warrant out for your arrest?",
    "Have you been the subject of a search warrant?",
    "Any bench warrants?",
    "C-r-i-m-i-n-a-l history",
    "crimin­al history",
    "ＣＲＩＭＩＮＡＬ history",
    "criminalhistory"
  ].freeze

  CREDIT = [
    "What is your credit score?",
    "May we run a credit check?",
    "Have you ever filed for bankruptcy?",
    "Do you have any outstanding debts?",
    "Are your wages being garnished?",
    "Any liens or judgments against you?",
    "credit_history"
  ].freeze

  ACCOUNTS = [
    "What is your Facebook password?",
    "Please share your social media login",
    "Log in with your Instagram so we can check it",
    "Password for your personal email",
    "Your Gmail login details",
    "pass word",
    "Instagram username and password",
    "Give us access to your Facebook account",
    "Social media credentials",
    "facebooklogin"
  ].freeze

  # Public profile links and handles are normal and lawful (§3501 is about account access).
  PROFILES = [
    "Link to your LinkedIn profile",
    "What is your Instagram handle?",
    "Facebook username",
    "X handle",
    "Your TikTok account",
    "Portfolio or social media link (optional)"
  ].freeze

  MILITARY = [
    "Are you a veteran?",
    "What is your military status?",
    "Type of discharge",
    "Were you honorably discharged?",
    "Please upload your DD-214",
    "Branch of service",
    "Are you in the National Guard or reserve unit?",
    "Have you served in the military?",
    "Have you ever served?",
    "Armed forces experience",
    "Are you currently serving in the military?",
    "Are you a reservist?",
    "Are you in the Army Reserve?",
    "Are you a member of the National Guard?",
    "Do you have any military obligations that affect your schedule?",
    "Have you ever enlisted?",
    "Did you serve in the military?",
    "Did you serve in the Army?",
    "Did you serve our country?",
    "Are you currently a service member?",
    "Are you in the Guard?",
    "Are you active military?",
    "Do you have any upcoming deployments?",
    "Do you serve in the National Guard?",
    "Are you active duty?",
    "Were you in the Navy?",
    "Are you in the Reserves?"
  ].freeze

  it "refuses every criminal-history phrasing with the §6102 sentence" do
    CRIMINAL.each do |label|
      expect(errors_for(label).join).to include("Guam law (22 GCA §6102) doesn't allow criminal-history questions before a conditional job offer."),
                                         "expected #{label.inspect} to be refused"
    end
  end

  it "refuses every credit-history phrasing with the §5201(h) sentence" do
    CREDIT.each do |label|
      expect(errors_for(label, field_type: "text").join).to include("Guam law (22 GCA §5201(h)) limits credit checks to certain jobs, with written consent. Ask HR."),
                                                             "expected #{label.inspect} to be refused"
    end
  end

  it "refuses every social media or email login and password phrasing with the §3501 sentence" do
    ACCOUNTS.each do |label|
      expect(errors_for(label, field_type: "text").join).to include(
        "Guam law (22 GCA §3501) doesn't allow asking for a social media or personal email password or login. " \
        "Asking for a public profile link or handle is fine."
      ), "expected #{label.inspect} to be refused"
    end
  end

  it "allows public profile links and handles" do
    PROFILES.each do |label|
      expect(errors_for(label, field_type: "text")).to eq([]), "expected #{label.inspect} to be allowed"
    end
  end

  it "keeps military service and ordinary uses of the same words apart from criminal history" do
    expect(CareersFieldValidator.detect_prohibited_category(key: "", label: "Have you served in the military?")).to eq("protected_class")
    expect(CareersFieldValidator.detect_prohibited_category(key: "", label: "Have you ever served time?")).to eq("criminal_history")
    [
      "Time served as a manager (years)",
      "Have you ever served as a team leader?",
      "Have you served as a shift supervisor?",
      "Did you serve as a team lead?",
      "Do you serve customers well?",
      "Did you serve food in a restaurant?",
      "Were you in guard positions before?",
      "Do you have a security guard license?",
      "Do you have teaching credentials?",
      "What credentials do you hold?",
      "Can you sign in visitors at the front desk?",
      "Do you have enlisted help?",
      "Does your experience warrant a higher starting rate?",
      "Describe your best shift in one sentence",
      "Do you have a warranty claims background?"
    ].each do |label|
      expect(errors_for(label, field_type: "text")).to eq([]), "expected #{label.inspect} to be allowed"
    end
  end

  it "refuses military and veteran status as a protected trait" do
    MILITARY.each do |label|
      expect(errors_for(label).join).to include("military or veteran status"), "expected #{label.inspect} to be refused"
    end
  end

  it "looks in the help text, the section, the choices and the key too" do
    expect(errors_for("Anything else?", field_type: "text", help_text: "Include any arrests.").join).to include("§6102")
    expect(errors_for("Pick one", field_type: "select", options: [ "No record", "Felony" ]).join).to include("§6102")
    # A stored key is checked too; on save, a question refused only by its key gets a fresh one.
    stored = [ { "key" => "instagram_password", "label" => "Tell us more", "field_type" => "text", "required" => false } ]
    expect(CareersFieldValidator.flagged_questions(stored).first[:reason]).to include("§3501")
    expect(errors_for("Tell us more", field_type: "text", key: "instagram_password")).to eq([])
  end

  it "refuses the not-allowed kinds of answer by name, with the law's sentence, whatever the words" do
    {
      "criminal_history" => "§6102", "background_check" => "§6102", "police_clearance" => "§6102",
      "credit_check" => "§5201(h)", "social_media_login" => "§3501", "password" => "§3501"
    }.each do |field_type, law|
      messages = errors_for("Anything you'd like to add", field_type: field_type)
      expect(messages.join).to include(law)
      expect(messages.join).not_to include("kind of answer we don't support")
    end
  end

  it "still allows ordinary job questions that share a word" do
    [
      "There is a 90-day probation period. Is that OK?",
      "Have you served customers in a bar before?",
      "Have you ever served alcohol?",
      "Do you have experience managing social media for a brand?",
      "Can you work a Saturday shift?",
      "Do you have a valid driver's license?",
      "Are you able to lift 50 lbs with or without reasonable accommodation?",
      "How did you hear about this opening?"
    ].each do |label|
      expect(errors_for(label)).to eq([]), "expected #{label.inspect} to be allowed"
    end
  end

  describe "questions saved before these rules" do
    let!(:branch) { Branch.create!(slug: "lc17-guam", name: "LC17 Guam", territory_code: "GU", timezone: "Pacific/Guam") }
    let!(:owner) { staff_with_roles!("owner") }
    let(:old_question) { { "key" => "convictions", "label" => "Have you been convicted of a felony?", "field_type" => "yes_no", "required" => false } }
    let(:ok_question) { { "key" => "weekend", "label" => "Can you work weekends?", "field_type" => "yes_no", "required" => false } }

    before { configure_test_clerk_jwks! }

    # A row as it was saved before LC-17: written straight to the database, past validation.
    def legacy_form!
      form = ApplicationFormTemplate.create!(name: "Synthetic Legacy Form", fields_json: [ ok_question ], active: true)
      form.update_columns(fields_json: [ ok_question, old_question ])
      form.reload
    end

    it "flags them on the form and on jobs that use it, without changing them" do
      form = legacy_form!
      job = JobPosting.create!(branch: branch, title: "Synthetic Driver", employment_type: "full_time", summary: "S.",
                               status: "draft", application_form_template: form)
      job.update_columns(custom_fields_json: [ { "key" => "job_credit", "label" => "What is your credit score?", "field_type" => "number", "required" => false } ])

      get "/api/v1/admin/application_form_templates", headers: staff_headers(owner)
      flagged = response.parsed_body["application_form_templates"].find { |t| t["id"] == form.id }["flagged_questions"]
      expect(flagged).to eq([ { "key" => "convictions", "label" => "Have you been convicted of a felony?",
                                "reason" => "The question \"Have you been convicted of a felony?\" can't be asked. " \
                                            "Guam law (22 GCA §6102) doesn't allow criminal-history questions before a " \
                                            "conditional job offer. Change or remove it." } ])

      get "/api/v1/admin/job_postings", headers: staff_headers(owner)
      job_flags = response.parsed_body["job_postings"].find { |j| j["id"] == job.id }["flagged_questions"]
      expect(job_flags.map { |q| [ q["key"], q["source"] ] }).to contain_exactly([ "job_credit", "job" ], [ "convictions", "form" ])

      expect(form.reload.fields_json).to eq([ ok_question, old_question ])
    end

    it "lets staff rename the form or close a job, but not save its questions or open a job until it's fixed" do
      form = legacy_form!
      expect(form.update(name: "Synthetic Renamed")).to be(true)
      expect(form.update(fields_json: [ ok_question, old_question, { "label" => "Can you drive?", "field_type" => "yes_no" } ])).to be(false)
      expect(form.errors[:fields_json].join).to include("§6102")

      job = JobPosting.create!(branch: branch, title: "Synthetic Picker", employment_type: "full_time", summary: "S.",
                               status: "draft", application_form_template: form)
      expect(job.update(status: "open")).to be(false)
      expect(job.errors[:base].join).to include("Fix it on the Application forms screen before opening this job.")

      job.update_columns(status: "open")
      expect(job.reload.update(status: "closed")).to be(true)

      expect(form.update(fields_json: [ ok_question ])).to be(true)
      expect(form.reload.flagged_questions).to eq([])
      expect(job.update(status: "open")).to be(true)
    end

    it "never asks a flagged question: the apply page, the submit check and the printable form leave it out" do
      required_old = old_question.merge("required" => true)
      form = ApplicationFormTemplate.create!(name: "Synthetic Open Form", fields_json: [ ok_question ], active: true)
      job = JobPosting.create!(branch: branch, title: "Synthetic Open Job", employment_type: "full_time", summary: "S.",
                               status: "open", application_form_template: form)
      # Saved before LC-17, on a job that's already open.
      form.update_columns(fields_json: [ ok_question, required_old ])
      job.update_columns(custom_fields_json: [ { "key" => "job_pw", "label" => "Your Facebook password", "field_type" => "text", "required" => true } ])

      get "/api/v1/public/jobs/#{job.slug}"
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("job", "effective_fields").map { |f| f["key"] }).to eq([ "weekend" ])

      allow(PlatformMode).to receive(:current).and_return("preview")
      post "/api/v1/public/jobs/#{job.slug}/applications", as: :json, params: {
        applicant_full_name: "Synthetic Applicant", applicant_email: "lc17-apply@example.test",
        applicant_phone: "+1 (671) 000-0170", consent_attested: true, answers: { weekend: "yes" }
      }
      expect(response).to have_http_status(:created)
      application = JobApplication.find_by!(public_reference: response.parsed_body.dig("application", "public_reference"))
      expect(application.answers_json.map { |a| a["key"] }).to eq([ "weekend" ])

      get "/api/v1/public/jobs/#{job.slug}/application.pdf"
      expect(response).to have_http_status(:ok)
      expect(response.body).to include("Can you work weekends?")
      expect(response.body).not_to include("convicted", "Facebook password")

      # The admin still sees both, flagged, and the stored questions are untouched.
      get "/api/v1/admin/job_postings", headers: staff_headers(owner)
      flags = response.parsed_body["job_postings"].find { |j| j["id"] == job.id }["flagged_questions"]
      expect(flags.map { |q| q["key"] }).to contain_exactly("convictions", "job_pw")
      expect(form.reload.fields_json).to eq([ ok_question, required_old ])
    end

    it "gives a rewritten question a fresh key when only its old key is refused, so the fix saves" do
      form = ApplicationFormTemplate.create!(name: "Synthetic Key Form", fields_json: [ ok_question ], active: true)
      legacy = { "key" => "what_is_your_credit_score", "label" => "What is your credit score?", "field_type" => "number", "required" => false }
      form.update_columns(fields_json: [ ok_question, legacy ])

      rewritten = legacy.merge("label" => "How many years have you worked in retail?")
      expect(form.reload.update(fields_json: [ ok_question, rewritten ])).to be(true)
      keys = form.reload.fields_json.map { |f| f["key"] }
      expect(keys.first).to eq("weekend")
      expect(keys.last).not_to eq("what_is_your_credit_score")
      expect(keys.last).to start_with("how_many_years")
      expect(form.flagged_questions).to eq([])

      # A lawful question keeps its key on every save.
      license = { "label" => "Do you have a valid driver's license?", "field_type" => "yes_no", "required" => false }
      form.update!(fields_json: form.fields_json + [ license ])
      key = form.reload.fields_json.last["key"]
      form.update!(fields_json: form.fields_json)
      expect(form.reload.fields_json.last["key"]).to eq(key)
    end

    it "refuses switching a flagged form back on" do
      form = legacy_form!
      form.update_columns(active: false)
      expect(form.reload.update(active: true)).to be(false)
      expect(form.errors[:fields_json].join).to include("§6102")
    end
  end
end
