require "rails_helper"
require Rails.root.join("db/migrate/20261226090100_refresh_current_privacy_default")

RSpec.describe RefreshCurrentPrivacyDefault do
  let(:setting) { SiteSetting.ensure_defaults! }
  let(:stamp) { Time.utc(2026, 12, 11) }

  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  [ AddCurrentGuamLegalPagesToSiteSettings::CURRENT_PRIVACY, described_class::PREVIOUS ].each_with_index do |default, index|
    it "updates default #{index + 1} and restores its original bytes and timestamp" do
      raw = "#{default.gsub("\n", "\r\n")}\r\n"
      setting.update_columns(current_privacy_markdown: raw, current_privacy_updated_at: stamp, updated_at: stamp)
      migrate(:up)
      expect(setting.reload.current_privacy_markdown).to eq(LegalPageDefaults::CURRENT_PRIVACY)
      expect(setting.current_privacy_updated_at).to be > stamp
      expect(setting.updated_at).to be > stamp
      migrate(:down)
      expect(setting.reload.current_privacy_markdown).to eq(raw)
      expect(setting.current_privacy_updated_at).to eq(stamp)
    end
  end

  it "leaves staff changes before and after migration alone" do
    setting.update_columns(current_privacy_markdown: "# Staff copy")
    migrate(:up)
    expect(setting.reload.current_privacy_markdown).to eq("# Staff copy")
    setting.update_columns(current_privacy_markdown: described_class::PREVIOUS)
    migrate(:up)
    setting.update_columns(current_privacy_markdown: "# Later edit")
    migrate(:down)
    expect(setting.reload.current_privacy_markdown).to eq("# Later edit")
  end
end
