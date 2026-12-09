require "rails_helper"
require Rails.root.join("db/migrate/20261210000004_refresh_terms_network_wording")

RSpec.describe RefreshTermsNetworkWording do
  let(:old_sentence) { described_class::OLD_SENTENCE }
  let(:new_sentence) { described_class::NEW_SENTENCE }

  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  it "replaces only the retired sentence and keeps an administrator's other Terms edits" do
    setting = SiteSetting.ensure_defaults!
    edited = "# Terms\n\nSynthetic admin paragraph.\n\n#{old_sentence} Synthetic trailing edit."
    setting.update_columns(terms_markdown: edited)

    migrate(:up)
    expect(setting.reload.terms_markdown).to eq(
      "# Terms\n\nSynthetic admin paragraph.\n\n#{new_sentence} Synthetic trailing edit."
    )

    migrate(:down)
    expect(setting.reload.terms_markdown).to eq(edited)
  end

  it "leaves Terms that no longer contain the retired sentence untouched" do
    setting = SiteSetting.ensure_defaults!
    setting.update_columns(terms_markdown: "Fully rewritten synthetic Terms.")

    migrate(:up)
    expect(setting.reload.terms_markdown).to eq("Fully rewritten synthetic Terms.")
  end
end
