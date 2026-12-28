require "rails_helper"
require Rails.root.join("db/migrate/20261221120600_refresh_stale_legal_defaults")

RSpec.describe RefreshStaleLegalDefaults do
  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  let(:stamp) { Time.utc(2026, 12, 11, 13, 23, 57) }
  let!(:setting) do
    SiteSetting.ensure_defaults!.tap do |row|
      row.update_columns(
        privacy_markdown: described_class::OLD_AMBROS_PRIVACY,
        current_terms_markdown: described_class::OLD_CURRENT_TERMS,
        current_official_rules_markdown: described_class::OLD_CURRENT_RULES,
        privacy_updated_at: stamp, current_terms_updated_at: stamp, current_official_rules_updated_at: stamp,
        updated_at: stamp
      )
    end
  end

  before do
    Branch.find_or_initialize_by(slug: "guam-hq").tap do |branch|
      branch.assign_attributes(name: "Synthetic Guam HQ", territory_code: "GU", timezone: "Pacific/Guam",
                               sort_order: 0, address: "1 Synthetic Way, Tamuning, GU 96913")
      branch.save!
    end
  end

  it "replaces texts still equal to the old starting wording, and down puts them back" do
    migrate(:up)
    setting.reload
    expect(setting.privacy_markdown).to eq(described_class::NEW_AMBROS_PRIVACY)
    expect(setting.privacy_markdown).not_to include("cg_age")
    expect(setting.current_official_rules_markdown)
      .to include("sealed envelope to Ambros Inc., 1 Synthetic Way, Tamuning, GU 96913, postmarked")
    expect(setting.current_official_rules_markdown).not_to include("[Mailing")
    expect(setting.current_terms_markdown).to include("# Contact us", "mailto:info@ambrosguam.com")
    # The migration preserves the wording published at the time.
    support = LegalPageDefaults.support_paragraph(email: described_class::DEFAULT_SUPPORT_EMAIL)
    expect(setting.current_terms_markdown).to eq("#{described_class::TERMS_BODY}\n\n# Contact us\n\n#{support}\n\n#{described_class::TERMS_CHANGES}")
    expect(setting.current_official_rules_markdown).to eq("#{described_class::RULES_BEFORE} #{HeadquartersMailingAddress.for_rules}#{described_class::RULES_AFTER}")
    expect(setting.current_terms_updated_at).to be > stamp
    expect(AuditLog.where(action: described_class::ACTION).count).to eq(1)
    after_up = setting.updated_at
    expect(after_up).to be > stamp

    migrate(:down)
    setting.reload
    expect(setting.privacy_markdown).to eq(described_class::OLD_AMBROS_PRIVACY)
    expect(setting.current_terms_markdown).to eq(described_class::OLD_CURRENT_TERMS)
    expect(setting.current_official_rules_markdown).to eq(described_class::OLD_CURRENT_RULES)
    expect(setting.current_terms_updated_at).to be_within(1.second).of(stamp)
    # updated_at moves forward both ways, so the legal pages' ETag changes.
    expect(setting.updated_at).to be > after_up
  end

  it "matches \\r\\n line endings and a trailing newline, and puts the raw bytes back on down" do
    crlf = "#{described_class::OLD_CURRENT_RULES.gsub("\n", "\r\n")}\r\n"
    trailing = "#{described_class::OLD_AMBROS_PRIVACY}\n\n"
    setting.update_columns(current_official_rules_markdown: crlf, privacy_markdown: trailing)

    migrate(:up)
    expect(setting.reload.current_official_rules_markdown).not_to include("[Mailing")
    expect(setting.privacy_markdown).to eq(described_class::NEW_AMBROS_PRIVACY)

    migrate(:down)
    expect(setting.reload.current_official_rules_markdown).to eq(crlf)
    expect(setting.privacy_markdown).to eq(trailing)
  end

  it "replaces the second earlier Ambros privacy default too" do
    setting.update_columns(privacy_markdown: described_class::OLD_AMBROS_PRIVACY_P1_17)
    migrate(:up)
    expect(setting.reload.privacy_markdown).to eq(described_class::NEW_AMBROS_PRIVACY)
  end

  it "leaves staff-edited texts alone, both ways" do
    setting.update_columns(current_official_rules_markdown: "# Synthetic edited rules")
    migrate(:up)
    expect(setting.reload.current_official_rules_markdown).to eq("# Synthetic edited rules")
    expect(setting.current_terms_markdown).to include("# Contact us")

    # A staff edit after the refresh is kept on rollback.
    setting.update_columns(current_terms_markdown: "# Synthetic later edit")
    migrate(:down)
    expect(setting.reload.current_terms_markdown).to eq("# Synthetic later edit")
    expect(setting.privacy_markdown).to eq(described_class::OLD_AMBROS_PRIVACY)
  end
end
