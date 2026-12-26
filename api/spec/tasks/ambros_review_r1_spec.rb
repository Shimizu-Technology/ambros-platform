require "rails_helper"
require "rake"
require "stringio"

RSpec.describe "ambros:review_r1_content" do
  around do |example|
    original = ENV.to_hash.slice("PLATFORM_MODE", "DRY_RUN")
    ENV["PLATFORM_MODE"] = "preview"
    ENV["DRY_RUN"] = "0"
    Rake.with_application do
      Rake::Task.define_task(:environment)
      load Rails.root.join("lib/tasks/ambros_review_r1.rake")
      example.run
    end
  ensure
    %w[PLATFORM_MODE DRY_RUN].each { |key| ENV[key] = original[key] }
  end

  let(:marker) { "preview" }

  before do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.ensure!(marker)
  end

  def run_task
    task = Rake::Task["ambros:review_r1_content"]
    task.reenable
    task.invoke
  end

  let(:branch) do
    Branch.find_or_initialize_by(slug: "guam-hq").tap do |hq|
      hq.update!(name: "Synthetic HQ", timezone: "Pacific/Guam", territory_code: "GU",
                 contact_email: AmbrosReviewContent::UNCONFIRMED_EMAILS.fetch(hq.slug),
                 hours_json: AmbrosReviewContent.old_hours("ChST", guam: true))
    end
  end

  it "prints the database first and refuses production mode" do
    ENV["PLATFORM_MODE"] = "production"
    expect { expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError) }.to output(/\ADatabase host=/).to_stdout
  end

  context "with a production marker" do
    let(:marker) { "production" }

    it "refuses writes even in preview mode" do
      expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
    end
  end

  it "defaults to an unlocked dry run and reports all targets without field contents" do
    ENV.delete("DRY_RUN")
    reward_brand(slug: "nutrl").update!(new_until: Date.new(2027, 3, 9))
    reward_brand(slug: "pokka").update!(new_until: nil)
    branch.update!(description: "Edited by staff.")
    sql = []
    capture = ->(event) { sql << event.payload[:sql] }
    output = StringIO.new
    allow($stdout).to receive(:puts) { |line| output.puts(line) }
    ActiveSupport::Notifications.subscribed(capture, "sql.active_record") { run_task }
    expect(sql.grep(/FOR UPDATE/i)).to be_empty
    expect(output.string).to include("Brand nutrl matched", "Brand pokka already-corrected", "Branch guam-hq mismatch",
                                     "description=mismatch", "Brand zolo mismatch (missing)")
    AmbrosReviewContent::LOGO_BATCH.each { |slug| expect(output.string).to include("Brand #{slug} ") }
    expect(output.string).not_to include("Edited by staff.", branch.contact_email)
    expect(branch.reload.hours_json).not_to be_empty
    expect(Brand.find_by!(slug: "nutrl").new_until).to eq(Date.new(2027, 3, 9))
  end

  it "rolls back earlier saves when a later correction fails" do
    branch
    reward_brand(slug: "nutrl").update!(new_until: Date.new(2027, 3, 9))
    allow_any_instance_of(Brand).to receive(:update_columns) do
      expect(branch.reload.hours_json).to eq({})
      raise ActiveRecord::StatementInvalid, "synthetic write failure"
    end
    expect { run_task }.to raise_error(ActiveRecord::StatementInvalid)
    expect(branch.reload.hours_json).not_to be_empty
    expect(branch.contact_email).to be_present
  end

  it "changes only the fingerprinted headquarters description" do
    stub_const("AmbrosReviewContent::OLD_HQ_DESCRIPTION", Digest::SHA256.hexdigest("Original headquarters."))
    branch.update!(description: "Original headquarters.")
    run_task
    expect(branch.reload.description).to start_with("Ambros was founded on Guam in 1949.")
    branch.update!(description: "Edited headquarters.")
    run_task
    expect(branch.reload.description).to eq("Edited headquarters.")
  end

  it "lists each field without writing in dry run and only updates once when applied" do
    branch
    ENV["DRY_RUN"] = "1"
    expect { run_task }.to output(/\ADatabase host=.*\n.*Would update Branch .*contact_email.*Would update Branch .*hours_json/m).to_stdout
    expect(branch.reload.hours_json).not_to be_empty
    expect(branch.contact_email).to be_present
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/Updated Branch id=#{branch.id} hours_json/).to_stdout
    expect(branch.reload.hours_json).to eq({})
    expect(branch.contact_email).to be_nil
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  it "preserves edited values, including one changed schedule row and independent arrival dates" do
    hours = branch.hours_json.deep_dup
    hours["office"].first["hours"] = "By appointment"
    branch.update!(contact_email: "office@example.test", hours_json: hours)
    setting = SiteSetting.current
    setting.update!(hero_eyebrow: "Ambros Inc. · Family-owned since 1949", hero_subheadline: "Custom headline")
    batch = reward_brand(slug: "nutrl")
    batch.update!(new_until: Date.new(2027, 3, 9))
    edited = reward_brand(slug: "pokka")
    edited.update!(new_until: Date.new(2027, 3, 10))
    unrelated = reward_brand(slug: "unrelated")
    unrelated.update!(new_until: batch.new_until)
    run_task
    expect(setting.reload.hero_eyebrow).to eq("A Guam family business, founded 1949")
    expect(setting.hero_subheadline).to eq("Custom headline")
    expect(branch.reload.contact_email).to eq("office@example.test")
    expect(branch.hours_json).to eq(hours)
    expect(batch.reload.new_until).to be_nil
    expect(edited.reload.new_until).to eq(Date.new(2027, 3, 10))
    expect(unrelated.reload.new_until).to eq(Date.new(2027, 3, 9))
  end

  it "dates the partnership total, clears the giving duration and preserves story text" do
    recycling = CommunityInitiative.create!(slug: "irecycle-guam", title: "Schools", body: "School recycling.", metric_highlight: "11M+ Cans Recycled")
    giving = CommunityInitiative.create!(slug: "veteran-island-community-support", title: "Community", body: "Local support.", metric_highlight: "75+ Years of Island Giving")
    run_task
    expect(recycling.reload.metric_highlight).to eq("11M+ cans recycled across the partnership by 2016")
    expect(giving.reload.metric_highlight).to be_nil
    expect(giving.body).to eq("Local support.")
  end

  it "matches whole milestone bodies, so a caption edited by staff is left alone" do
    old = "Synthetic copy. Pictured in 1986."
    slug = "1986-family-and-divisions"
    replacement = AmbrosReviewContent::HISTORY.fetch(slug).last
    stub_const("AmbrosReviewContent::HISTORY", { slug => [ Digest::SHA256.hexdigest(old), replacement ] })
    stop = HistoryMilestone.create!(era_slug: slug, body: old, title: "Two divisions", year_label: "1986", stop_location: "Guam")
    run_task
    expect(stop.reload.body).to include("two divisions")
    expect(stop.body).not_to include("Pictured")
    stop.update!(body: "#{old} Revised.")
    run_task
    expect(stop.reload.body).to end_with("Revised.")
  end

  it "updates only the old line and puts both requirements in the shared job summary" do
    old_phone = "+1 (684) 000-0100"
    old_summary = "Synthetic summary."
    stub_const("AmbrosReviewContent::OLD_SOPAC_PHONE", Digest::SHA256.hexdigest(old_phone))
    stub_const("AmbrosReviewContent::OLD_MERCHANDISER_SUMMARY", Digest::SHA256.hexdigest(old_summary))
    island = Branch.find_or_initialize_by(slug: "american-samoa-sopac")
    island.update!(name: "Synthetic island", territory_code: "AS", timezone: "Pacific/Pago_Pago", phone: old_phone)
    job = JobPosting.create!(slug: "merchandiser-guam-hq", title: "Synthetic job", branch: branch, summary: old_summary, employment_type: "full_time")
    run_task
    expect(island.reload.phone).to eq("+1 (684) 699-0472")
    expect(job.reload.summary).to start_with("You need a valid driver’s license and must be able to lift 50 lb.")
    island.update!(phone: "+1 (684) 000-0101")
    job.update!(summary: "Custom summary.", qualifications: "Custom requirements.")
    run_task
    expect(island.reload.phone).to eq("+1 (684) 000-0101")
    expect(job.reload.summary).to eq("Custom summary.")
    expect(job.qualifications).to eq("Custom requirements.")
  end

  it "relabels only the old eligibility question and leaves an edited one alone" do
    question = ->(label) { { "key" => "work_authorized", "label" => label, "field_type" => "yes_no", "required" => true } }
    shift = { "key" => "preferred_shift", "label" => "Preferred Shift Availability", "field_type" => "text", "required" => false }
    template = ApplicationFormTemplate.find_or_initialize_by(slug: "default-standard-application")
    template.update!(name: "Synthetic application", active: true,
                     fields_json: [ question.call(AmbrosReviewContent::OLD_WORK_LABEL), shift ])
    run_task
    labels = template.reload.fields_json.map { |field| field["label"] }
    expect(labels).to eq([ AmbrosReviewContent::WORK_LABEL, "Preferred Shift Availability" ])
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
    template.update!(fields_json: [ question.call("Can you work here?"), shift ])
    ENV["DRY_RUN"] = "1"
    expect { run_task }.to output(/ApplicationFormTemplate default-standard-application mismatch/).to_stdout
    ENV["DRY_RUN"] = "0"
    run_task
    expect(template.reload.fields_json.first["label"]).to eq("Can you work here?")
  end

  it "changes only the eligibility label and keeps other stored question keys as they are" do
    legacy = { "key" => "credit_score", "label" => "Shift", "field_type" => "text", "required" => false }
    old = { "key" => "work_authorized", "label" => AmbrosReviewContent::OLD_WORK_LABEL, "field_type" => "yes_no", "required" => true }
    template = ApplicationFormTemplate.find_or_initialize_by(slug: "default-standard-application")
    template.update!(name: "Synthetic application", active: true, fields_json: [])
    template.update_columns(fields_json: [ old, legacy ])
    run_task
    expect(template.reload.fields_json).to eq([ old.merge("label" => AmbrosReviewContent::WORK_LABEL), legacy ])
  end

  it "writes only the corrected job columns and keeps the job's stored questions as they are" do
    old_summary = "Synthetic summary."
    stub_const("AmbrosReviewContent::OLD_MERCHANDISER_SUMMARY", Digest::SHA256.hexdigest(old_summary))
    legacy = [ { "key" => "credit_score", "label" => "Shift", "field_type" => "text", "required" => false } ]
    job = JobPosting.create!(slug: "merchandiser-guam-hq", title: "Synthetic job", branch: branch, summary: old_summary, employment_type: "full_time")
    job.update_columns(custom_fields_json: legacy)
    expect { run_task }.to output(/Updated JobPosting id=#{job.id} summary/).to_stdout
    expect(job.reload.summary).to start_with("You need a valid driver’s license")
    expect(job.custom_fields_json).to eq(legacy)
  end

  it "relabels the template on every bundle load and stays unchanged on a repeat" do
    old = { "key" => "work_authorized", "label" => AmbrosReviewContent::OLD_WORK_LABEL, "field_type" => "yes_no", "required" => true }
    load = lambda do
      CmsSeedBundleLoader.load!(bundle_data: {
        "application_form_templates" => [
          { "slug" => "default-standard-application", "name" => "Synthetic application", "fields_json" => [ old ], "active" => true }
        ]
      })
      ApplicationFormTemplate.find_by!(slug: "default-standard-application").fields_json.first["label"]
    end
    expect(load.call).to eq(AmbrosReviewContent::WORK_LABEL)
    expect(load.call).to eq(AmbrosReviewContent::WORK_LABEL)
  end

  context "with all types of corrected content" do
    let(:era) { "1986-family-and-divisions" }
    let(:bundle) do
      {
        site_settings: { hero_eyebrow: "Ambros Inc. · Family-owned since 1949",
                         hero_subheadline: "Beverages, household goods and industrial supplies for Guam and the islands, from one family since 1949." },
        branches: [ branch.attributes.slice("name", "slug", "territory_code", "timezone", "contact_email", "hours_json", "description") ],
        brands: [ { slug: "nutrl", brand_category_slug: "beer", name: "Synthetic brand", new_until: "2027-03-09" } ],
        history_milestones: [ { era_slug: era, title: "Divisions", body: "Old milestone.", year_label: "1986", stop_location: "Guam" } ],
        contact_desks: [ { slug: "guam-paper-cleaning-hygiene", name: "Paper, Cleaning & Hygiene", branch_slug: branch.slug,
                           description: "Old desk.", uses_main_line: true } ],
        community_initiatives: [
          { slug: "veteran-island-community-support", title: "Support", metric_highlight: "75+ Years of Island Giving", body: "Old story." },
          { slug: "irecycle-guam", title: "Recycling", metric_highlight: "11M+ Cans Recycled", body: "Recycling." }
        ],
        job_postings: [ { slug: "merchandiser-guam-hq", branch_slug: branch.slug, title: "Synthetic job",
                          summary: "Old summary.", qualifications: "Old qualifications." } ]
      }
    end

    before do
      reward_category("beer")
      branch.update!(description: "Old headquarters.")
      stub_const("AmbrosReviewContent::OLD_HQ_DESCRIPTION", Digest::SHA256.hexdigest("Old headquarters."))
      stub_const("AmbrosReviewContent::OLD_PAPER_DESCRIPTION", Digest::SHA256.hexdigest("Old desk."))
      stub_const("AmbrosReviewContent::OLD_VETERAN_BODY", Digest::SHA256.hexdigest("Old story."))
      stub_const("AmbrosReviewContent::OLD_MERCHANDISER_SUMMARY", Digest::SHA256.hexdigest("Old summary."))
      stub_const("AmbrosReviewContent::OLD_MERCHANDISER_QUALIFICATIONS", Digest::SHA256.hexdigest("Old qualifications."))
      stub_const("AmbrosReviewContent::HISTORY", { era => [ Digest::SHA256.hexdigest("Old milestone."), "Corrected milestone." ] })
    end

    def corrected_fields
      {
        setting: SiteSetting.current.slice(:hero_eyebrow, :hero_subheadline),
        hq: branch.reload.slice(:hours_json, :contact_email, :description),
        arrival: Brand.find_by!(slug: "nutrl").new_until,
        milestone: HistoryMilestone.find_by!(era_slug: era).body,
        desk: ContactDesk.find_by!(slug: "guam-paper-cleaning-hygiene").description,
        recycling: CommunityInitiative.find_by!(slug: "irecycle-guam").metric_highlight,
        support: CommunityInitiative.find_by!(slug: "veteran-island-community-support").slice(:body, :metric_highlight),
        job: JobPosting.find_by!(slug: "merchandiser-guam-hq").slice(:summary, :qualifications)
      }
    end

    def expect_corrections
      fields = corrected_fields
      expect(fields[:setting]).to eq(SiteSetting::DEFAULT_ATTRIBUTES.slice(:hero_eyebrow, :hero_subheadline).stringify_keys)
      expect(fields[:hq]).to include("hours_json" => {}, "contact_email" => nil, "description" => start_with("Ambros was founded"))
      expect(fields[:arrival]).to be_nil
      expect(fields[:milestone]).to eq("Corrected milestone.")
      expect(fields[:desk]).to include("infant formula or jerky", "ask the operator")
      expect(fields[:recycling]).to include("by 2016")
      expect(fields[:support]).to include("metric_highlight" => nil, "body" => include("veterans a discount on boat entry"))
      fields[:job].each_value { |value| expect(value).to include("valid driver’s license", "50 lb") }
    end

    it "applies the corrections when loading an old CMS bundle" do
      CmsSeedBundleLoader.load!(bundle_data: bundle)
      expect_corrections
    end

    it "keeps every corrected field through a full nightly refresh" do
      SiteSetting.current.update!(bundle[:site_settings])
      reward_brand(slug: "nutrl").update!(new_until: bundle[:brands].first[:new_until])
      HistoryMilestone.create!(bundle[:history_milestones].first)
      ContactDesk.create!(bundle[:contact_desks].first.except(:branch_slug).merge(branch: branch))
      CommunityInitiative.create!(bundle[:community_initiatives])
      JobPosting.create!(bundle[:job_postings].first.except(:branch_slug).merge(branch: branch, employment_type: "full_time"))
      island = Branch.find_or_initialize_by(slug: "american-samoa-sopac")
      island.update!(name: "Synthetic island", territory_code: "AS", timezone: "Pacific/Pago_Pago", phone: "+1 (684) 000-0100")
      stub_const("AmbrosReviewContent::OLD_SOPAC_PHONE", Digest::SHA256.hexdigest(island.phone))
      run_task
      expect_corrections
      expect(island.reload.phone).to eq("+1 (684) 699-0472")
      expect do
        PreviewDemoRefresh.call(env: { "PLATFORM_MODE" => "preview", "SANDBOX_OTP_ALLOWLIST" => demo_phone(41) }, out: StringIO.new)
      end.not_to change { [ corrected_fields, island.reload.phone ] }
    end
  end
end
