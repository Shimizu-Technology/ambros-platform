require "rails_helper"
require "rake"
require Rails.root.join("db/migrate/20261221120600_refresh_stale_legal_defaults")

RSpec.describe "current:review_r2_content" do
  let(:setting) { SiteSetting.ensure_defaults! }
  let(:stamp) { 3.days.ago.change(usec: 0) }
  let!(:golf) do
    event = CuratedEvent.find_or_initialize_by(slug: "current-guam-golf-day")
    event.update!(title: "Synthetic round", summary: "Choose a course.",
                  site_scope: "current", timezone: "Pacific/Guam", starts_at: 1.day.from_now, ends_at: nil,
                  source_kind: "hafagolf", partner_link_url: HafapassConfig::HAFAGOLF_URL,
                  venue: "South golf course, first tee, Yona", is_sample: true)
    event
  end

  around do |example|
    original = ENV.delete("DRY_RUN")
    Rake.with_application do
      load Rails.root.join("lib/tasks/current_review_r2.rake")
      Rake::Task.define_task(:environment)
      example.run
    end
  ensure
    ENV["DRY_RUN"] = original
  end

  before do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
    old = RefreshStaleLegalDefaults
    setting.update_columns(current_terms_markdown: old::OLD_CURRENT_TERMS,
                           current_official_rules_markdown: old::OLD_CURRENT_RULES)
    ActiveRecord::Migration.suppress_messages { old.new.migrate(:up) }
    setting.reload.update_columns(current_terms_updated_at: stamp, current_official_rules_updated_at: stamp, updated_at: stamp)
  end

  def run_task
    task = Rake::Task["current:review_r2_content"]
    task.reenable
    task.invoke
  end

  it "identifies the database first, previews by default, then changes only the old defaults once" do
    expect { run_task }.to output(/\ADatabase host=.* database=.*\nWould update .*current_terms_markdown.*3 field\(s\) would change/m).to_stdout
    expect(setting.reload.updated_at).to eq(stamp)
    expect(golf.reload.venue).to start_with("South golf course")
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/3 field\(s\) changed/).to_stdout
    expect(setting.reload.current_terms_markdown).to eq(LegalPageDefaults.current_terms)
    expect(setting.current_terms_markdown).to include("Bud Family and Michelob Ultra 12-packs",
      "If points ever expire, the rule will be posted here before it applies.", "Beer Institute",
      "Please enjoy responsibly, and never drink and drive.")
    expect(setting.current_terms_markdown).not_to match(/IARD|International Alliance|365/)
    expect(setting.current_official_rules_markdown).to eq(LegalPageDefaults.current_official_rules)
    expect(setting.current_official_rules_markdown).to include("When a drawing is open", "Free entry by mail")
    expect(setting.current_official_rules_markdown).not_to include("Spend points on an entry")
    expect([ setting.updated_at, setting.current_terms_updated_at, setting.current_official_rules_updated_at ]).to all(be > stamp)
    expect(golf.reload.venue).to eq("Guam")
    applied = setting.updated_at
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
    expect(setting.reload.updated_at).to eq(applied)
  end

  it "recognizes the original fallback contact and address after settings change" do
    old = RefreshStaleLegalDefaults
    support = LegalPageDefaults.support_paragraph(email: MemberSupportContact::DEFAULT_EMAIL)
    terms = "#{old::TERMS_BODY}\n\n# Contact us\n\n#{support}\n\n#{old::TERMS_CHANGES}"
    rules = "#{old::RULES_BEFORE} #{HeadquartersMailingAddress::FALLBACK}#{old::RULES_AFTER}"
    setting.update_columns(current_support_email: "support@example.test", current_terms_markdown: terms,
                           current_official_rules_markdown: rules)
    Branch.find_or_initialize_by(slug: "guam-hq").update!(name: "Synthetic HQ", territory_code: "GU",
                                                          timezone: "Pacific/Guam", address: "1 Synthetic Way")
    expect { run_task }.to output(/3 field\(s\) would change/).to_stdout
    expect(setting.reload.current_terms_markdown).to eq(terms)
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/3 field\(s\) changed/).to_stdout
    expect(setting.reload.current_terms_markdown).to eq(LegalPageDefaults.current_terms).and include("support@example.test")
    expect(setting.current_official_rules_markdown).to eq(LegalPageDefaults.current_official_rules).and include("1 Synthetic Way")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  it "allows CRLF and trailing whitespace but preserves a staff edit within a paragraph" do
    terms = setting.current_terms_markdown.gsub("\n", "  \r\n") + "\t\r\n"
    rules = setting.current_official_rules_markdown.gsub("\n", "\r\n") + " \r\n"
    setting.update_columns(current_terms_markdown: terms, current_official_rules_markdown: rules)
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/3 field\(s\) changed/).to_stdout
    expect(setting.reload.current_terms_markdown).to eq(LegalPageDefaults.current_terms)
    expect(setting.current_official_rules_markdown).to eq(LegalPageDefaults.current_official_rules)

    edited = rules.sub("Rewards shop", "Rewards catalog")
    setting.update_columns(current_official_rules_markdown: edited)
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
    expect(setting.reload.current_official_rules_markdown).to eq(edited)
  end

  it "preserves edits anywhere in a document and a specific venue" do
    edited = "#{setting.current_terms_markdown}\n\nStaff edit."
    setting.update_columns(current_terms_markdown: edited)
    golf.update_columns(venue: "Synthetic club")
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/1 field\(s\) changed/).to_stdout
    expect(setting.reload.current_terms_markdown).to eq(edited)
    expect(setting.current_terms_updated_at).to eq(stamp)
    expect(setting.current_official_rules_markdown).to eq(LegalPageDefaults.current_official_rules)
    expect(golf.reload.venue).to eq("Synthetic club")
  end

  it "never edits a real event or staff rules" do
    setting.update_columns(current_official_rules_markdown: "# Staff rules")
    golf.update_columns(is_sample: false)
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/1 field\(s\) changed/).to_stdout
    expect(setting.reload.current_official_rules_markdown).to eq("# Staff rules")
    expect(golf.reload.venue).to start_with("South golf course")
  end

  it "refuses a production marker" do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "production")
    expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
  end

  it "refuses an invalid dry-run switch" do
    ENV["DRY_RUN"] = "false"
    expect { run_task }.to raise_error(SystemExit)
  end
end
