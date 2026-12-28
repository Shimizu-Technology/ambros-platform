require "rails_helper"
require "rake"
require Rails.root.join("db/migrate/20261221120600_refresh_stale_legal_defaults")

RSpec.describe "current:review_r5_fixes" do
  let(:setting) { SiteSetting.ensure_defaults! }
  let(:previous) { LegalPageDefaults.current_terms(email: MemberSupportContact::DEFAULT_EMAIL) }
  let(:stamp) { 3.days.ago.change(usec: 0) }

  around do |example|
    original = ENV.delete("DRY_RUN")
    Rake.with_application do
      load Rails.root.join("lib/tasks/current_review_r5_fixes.rake")
      Rake::Task.define_task(:environment)
      example.run
    end
  ensure
    ENV["DRY_RUN"] = original
  end

  before do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
    setting.update_columns(current_terms_markdown: previous, current_terms_updated_at: stamp, updated_at: stamp)
  end

  def run_task
    task = Rake::Task["current:review_r5_fixes"]
    task.reenable
    task.invoke
  end

  it "prints the target first, previews by default and updates the old Terms exactly once" do
    expect { run_task }.to output(/\ADatabase host=.* database=.*\nWould update .*current_terms_markdown/).to_stdout
    expect(setting.reload.updated_at).to eq(stamp)
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/Updated .*current_terms_markdown/).to_stdout
    expect(setting.reload.current_terms_markdown).to eq(LegalPageDefaults::CURRENT_TERMS).and include("tel:+16714771826")
    expect(setting.current_terms_updated_at).to be > stamp
    applied = setting.updated_at
    expect { run_task }.to output(/Skipped/).to_stdout
    expect(setting.reload.updated_at).to eq(applied)
  end

  it "recognizes the earlier template without changing the rest of the document" do
    old = RefreshStaleLegalDefaults
    paragraph = LegalPageDefaults.support_paragraph(email: old::DEFAULT_SUPPORT_EMAIL)
    original = "#{old::TERMS_BODY}\n\n# Contact us\n\n#{paragraph}\n\n#{old::TERMS_CHANGES}"
    setting.update_columns(current_terms_markdown: original)
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/Updated/).to_stdout
    expect(setting.reload.current_terms_markdown).to eq(original.sub(paragraph, LegalPageDefaults.support_paragraph(setting.member_support)))
  end

  it "rejects an invalid dry run switch" do
    ENV["DRY_RUN"] = "invalid"
    expect { run_task }.to raise_error(SystemExit)
    expect(setting.reload.updated_at).to eq(stamp)
  end

  it "uses the configured contact and leaves it in place" do
    setting.update_columns(current_support_email: "help@example.test")
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/Updated/).to_stdout
    expect(setting.reload.current_terms_markdown).to include("mailto:help@example.test")
    expect(setting.current_support_email).to eq("help@example.test")
  end

  it "skips a document with any staff edits" do
    edited = "#{previous}\n\nEdited."
    setting.update_columns(current_terms_markdown: edited)
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to output(/Skipped/).to_stdout
    expect(setting.reload.current_terms_markdown).to eq(edited)
    expect(setting.current_terms_updated_at).to eq(stamp)
  end

  it "refuses production" do
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "production")
    ENV["DRY_RUN"] = "0"
    expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
    expect(setting.reload.current_terms_markdown).to eq(previous)
  end
end
