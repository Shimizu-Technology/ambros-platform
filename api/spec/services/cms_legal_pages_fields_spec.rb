require "rails_helper"

# Slice L1 through the seed bundle: Current Guam's Terms, Privacy and Official Rules travel from
# preview to production; the target stamps their Last updated dates (and bumps the applicant
# notice version) itself; an older bundle keeps the target's own pages and says to re-export.
RSpec.describe "Seed bundle: legal pages (L1)" do
  let(:memory_storage) { CmsBundleStorage::MemoryAdapter.new }

  before { CmsBundleStorage.adapter = memory_storage }

  it "round-trips Current Guam's legal pages from export to a production import" do
    SiteSetting.ensure_defaults!.update!(current_terms_markdown: "# Synthetic terms",
                                         current_privacy_markdown: "# Synthetic privacy",
                                         current_official_rules_markdown: "# Synthetic rules")

    bundle = CmsContentPromoter.export(s3_key: "promotions/l1.json", storage_adapter: memory_storage)
    settings = bundle["data"]["site_settings"]
    expect(settings).to include("current_terms_markdown" => "# Synthetic terms",
                                "current_privacy_markdown" => "# Synthetic privacy",
                                "current_official_rules_markdown" => "# Synthetic rules")
    expect(settings.keys).not_to include("applicant_notice_version", "current_terms_updated_at")

    SiteSetting.current.update_columns(current_terms_markdown: "Changed", current_terms_updated_at: 5.days.ago)

    result = CmsContentPromoter.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
    expect(result[:warnings]).to eq([])
    setting = SiteSetting.current.reload
    expect(setting).to have_attributes(current_terms_markdown: "# Synthetic terms",
                                       current_official_rules_markdown: "# Synthetic rules")
    expect(setting.current_terms_updated_at).to be_within(1.minute).of(Time.current)
  end

  it "bumps the applicant notice version when an import changes the notice" do
    setting = SiteSetting.ensure_defaults!
    version = setting.applicant_notice_version

    CmsSeedBundleLoader.load!(bundle_data: { "site_settings" => { "applicant_privacy_notice" => "Synthetic imported notice." } })

    expect(setting.reload.applicant_notice_version).not_to eq(version)
    expect(setting.applicant_notice_version).to match(/\A\d{4}-\d{2}-v\d+\z/)
  end

  it "keeps the target's own pages and asks for a re-export when a bundle predates L1" do
    setting = SiteSetting.ensure_defaults!
    terms = setting.current_terms_markdown

    result = CmsSeedBundleLoader.load!(bundle_data: { "site_settings" => { "terms_markdown" => setting.terms_markdown,
                                                                          "founder_media_object_key" => nil } })

    expect(setting.reload.current_terms_markdown).to eq(terms)
    expect(result[:warnings]).to include(a_string_including("Current Guam's Terms, Privacy and Official Rules", "Re-export"))
  end

  it "carries the member support contact, and an older bundle keeps the target's own" do
    SiteSetting.ensure_defaults!.update!(current_support_email: "help@example.test",
                                         current_support_phone: "(671) 000-0100",
                                         current_support_label: "Rewards help")
    bundle = CmsContentPromoter.export(s3_key: "promotions/support.json", storage_adapter: memory_storage)
    expect(bundle["data"]["site_settings"]).to include("current_support_email" => "help@example.test",
                                                       "current_support_phone" => "(671) 000-0100",
                                                       "current_support_label" => "Rewards help")

    SiteSetting.current.update!(current_support_email: "target@example.test", current_support_phone: nil,
                                current_support_label: nil)
    CmsContentPromoter.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
    expect(SiteSetting.current.reload).to have_attributes(current_support_email: "help@example.test",
                                                          current_support_phone: "(671) 000-0100")

    SiteSetting.current.update!(current_support_email: "target@example.test")
    CmsSeedBundleLoader.load!(bundle_data: { "site_settings" => { "footer_greeting" => "Håfa Adai!" } })
    expect(SiteSetting.current.reload.current_support_email).to eq("target@example.test")
  end
end
