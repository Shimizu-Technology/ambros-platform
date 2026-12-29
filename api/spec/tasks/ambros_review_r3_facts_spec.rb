require "rails_helper"
require "rake"
require "stringio"

RSpec.describe "ambros:review_r3_facts" do
  let(:marker) { "preview" }

  let(:old_legal) do
    {
      terms_markdown: "Previous terms", privacy_markdown: "Previous privacy",
      applicant_privacy_notice: "Previous notice"
    }
  end
  let(:profile) { { slug: "test-leader", name: "Synthetic Leader", title: "Chief Executive Officer" } }
  let(:water) { "emergency-typhoon-water-relief" }

  around do |example|
    original = ENV.to_hash.slice("PLATFORM_MODE", "DRY_RUN")
    ENV["PLATFORM_MODE"] = "preview"
    ENV["DRY_RUN"] = "0"
    Rake.with_application do
      Rake::Task.define_task(:environment)
      load Rails.root.join("lib/tasks/ambros_review_r3_facts.rake")
      example.run
    end
  ensure
    %w[PLATFORM_MODE DRY_RUN].each { |key| ENV[key] = original[key] }
  end

  before do
    stub_const("AmbrosReviewR3Facts::PROFILE_SLUG", Digest::SHA256.hexdigest(profile[:slug]))
    stub_const("AmbrosReviewR3Facts::OLD_LEGAL", old_legal.transform_values { |value| Digest::SHA256.hexdigest(value) })
    stories = AmbrosReviewR3Facts::STORIES.transform_values { |_, body| [ Digest::SHA256.hexdigest("Old body"), body ] }
    stub_const("AmbrosReviewR3Facts::STORIES", stories)
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.ensure!(marker)
  end

  def run_task
    task = Rake::Task["ambros:review_r3_facts"]
    task.reenable
    task.invoke
  end

  it "prints the database first, refuses production and rejects unknown modes" do
    ENV["DRY_RUN"] = "true"
    expect { run_task }.to raise_error(SystemExit)
    ENV["DRY_RUN"] = "0"
    ENV["PLATFORM_MODE"] = "production"
    expect { expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError) }.to output(/\ADatabase host=.+ database=/).to_stdout
  end

  context "with a production database marker" do
    let(:marker) { "production" }

    it "refuses changes even when configured for preview" do
      expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError)
    end
  end

  it "defaults to a dry run, then stamps only matched legal fields and versions the notice once" do
    settings = SiteSetting.ensure_defaults!
    settings.update!(old_legal.merge(privacy_markdown: "Staff privacy"))
    version = settings.applicant_notice_version
    privacy_date = settings.privacy_updated_at
    ENV.delete("DRY_RUN")
    expect { run_task }.to output(/terms_markdown=matched privacy_markdown=mismatch.*2 field\(s\) would change/m).to_stdout
    expect(settings.reload.terms_markdown).to eq("Previous terms")
    expect(settings.applicant_notice_version).to eq(version)

    ENV["DRY_RUN"] = "0"
    travel 1.day do
      expect { run_task }.to output(/2 field\(s\) changed/).to_stdout
      expect(settings.reload).to have_attributes(
        terms_markdown: LegalPageDefaults::AMBROS_TERMS,
        privacy_markdown: "Staff privacy", privacy_updated_at: privacy_date,
        applicant_privacy_notice: LegalPageDefaults::APPLICANT_PRIVACY_NOTICE,
        applicant_notice_version: SiteSetting.next_applicant_notice_version(version),
        terms_updated_at: Time.current, applicant_privacy_notice_updated_at: Time.current
      )
      expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
    end
  end

  it "leaves names, other profiles, confirmed suppliers and revised stories alone" do
    leader = LeadershipProfile.create!(profile)
    other = LeadershipProfile.create!(profile.merge(slug: "another-leader"))
    wine = reward_brand(slug: "angels-ink")
    wine.update!(supplier_name: "Wente Family Estates", summary: "Staff summary")
    story = CommunityInitiative.create!(slug: water, title: "Water", body: "Old body")
    run_task
    expect(leader.reload).to have_attributes(title: "", name: profile[:name])
    expect(leader).to be_valid
    expect(other.reload.title).to eq(profile[:title])
    expect(wine.reload).to have_attributes(supplier_name: nil, summary: "Staff summary")
    expect(story.reload.body).to include("2023", "canned drinking water")
    leader.update!(title: "Manager")
    wine.update!(supplier_name: "Confirmed")
    story.update!(body: "Staff copy")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end

  it "keeps legacy bundles corrected across repeat loads and nightly refresh" do
    reward_category("wine")
    bundle = {
      site_settings: old_legal,
      leadership_profiles: [ profile ],
      brands: [ { slug: "angels-ink", name: "Wine", brand_category_slug: "wine", supplier_name: "Wente Family Estates" } ],
      community_initiatives: [ { slug: "irecycle-guam", title: "School program", body: "Old body" } ]
    }
    2.times { CmsSeedBundleLoader.load!(bundle_data: bundle) }
    PreviewDemoRefresh.call(env: { "PLATFORM_MODE" => "preview", "SANDBOX_OTP_ALLOWLIST" => demo_phone(41) }, out: StringIO.new)
    expect(SiteSetting.current).to have_attributes(SiteSetting::DEFAULT_ATTRIBUTES.slice(*old_legal.keys))
    expect(LeadershipProfile.find_by!(slug: profile[:slug]).title).to eq("")
    expect(Brand.find_by!(slug: "angels-ink").supplier_name).to be_nil
    expect(CommunityInitiative.find_by!(slug: "irecycle-guam").body).to include("2007")
    expect { run_task }.to output(/0 field\(s\) changed/).to_stdout
  end
end
