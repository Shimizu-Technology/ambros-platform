require "rails_helper"
require "rake"

RSpec.describe "cms rake tasks rebuild the prerendered site" do
  let(:hook_url) { "https://api.netlify.com/build_hooks/synthetic123456" }
  let(:posts) { [] }

  before(:all) do
    Rake.application = Rake::Application.new
    Rake.application.rake_require("tasks/cms", [ Rails.root.join("lib").to_s ])
    Rake::Task.define_task(:environment)
  end

  around do |example|
    original_hook = ENV["NETLIFY_AMBROS_BUILD_HOOK_URL"]
    original_mode = ENV["MODE"]
    original_path = ENV["CMS_PROMOTE_PATH"]
    example.run
  ensure
    ENV["NETLIFY_AMBROS_BUILD_HOOK_URL"] = original_hook
    ENV["MODE"] = original_mode
    ENV["CMS_PROMOTE_PATH"] = original_path
    NetlifyRebuildHookService.http_poster = nil
    NetlifyRebuildHookService.reset_debounce_state!
  end

  before do
    NetlifyRebuildHookService.http_poster = ->(uri:, reason:) { posts << { uri: uri.to_s, reason: reason } }
    allow(CmsSeedBundleLoader).to receive(:load!) do
      SiteSetting.current.update!(hero_headline: "Imported hero")
      { source: "local", counts: { site_settings: 1 } }
    end
    allow(CmsContentPromoter).to receive(:import!) do
      SiteSetting.current.update!(footer_greeting: "Imported footer")
      { source: "local", counts: { site_settings: 1 }, flagged_unpromoted_media_count: 0 }
    end
  end

  it "does not flush another edit when the bundle only changes live content" do
    ENV["NETLIFY_AMBROS_BUILD_HOOK_URL"] = hook_url
    SiteSetting.current.update!(hero_headline: "Pending admin edit")
    allow(CmsSeedBundleLoader).to receive(:load!).and_return({ source: "local", counts: { brands: 1 } })
    run_task("cms:load_seed_bundle")
    expect(posts).to be_empty
  end

  def run_task(name)
    task = Rake::Task[name]
    task.reenable
    expect { task.invoke }.to output.to_stdout
  end

  it "posts the build hook synchronously, with no debounce, after a successful seed load" do
    ENV["NETLIFY_AMBROS_BUILD_HOOK_URL"] = hook_url

    run_task("cms:load_seed_bundle")

    expect(posts).to eq([ { uri: hook_url, reason: "cms:load_seed_bundle" } ])
  end

  it "posts the build hook synchronously after a successful content import" do
    ENV["NETLIFY_AMBROS_BUILD_HOOK_URL"] = hook_url
    ENV["MODE"] = "import"
    ENV["CMS_PROMOTE_PATH"] = "/tmp/synthetic-promote-bundle.json"

    run_task("cms:promote_content")

    expect(posts).to eq([ { uri: hook_url, reason: "cms:promote_content import" } ])
  end

  it "skips the rebuild when the build hook URL is not configured" do
    ENV["NETLIFY_AMBROS_BUILD_HOOK_URL"] = ""

    run_task("cms:load_seed_bundle")

    expect(posts).to be_empty
  end

  it "finishes the load but warns with the HTTP status when the hook answers non-2xx" do
    ENV["NETLIFY_AMBROS_BUILD_HOOK_URL"] = hook_url
    NetlifyRebuildHookService.http_poster = ->(**) { 502 }

    task = Rake::Task["cms:load_seed_bundle"]
    task.reenable
    expect { task.invoke }
      .to output(/CMS seed bundle loaded/).to_stdout
      .and output(/WARNING: Netlify prerender rebuild did not run \(status=http_error http_status=502\)/).to_stderr
  end

  it "finishes the import but warns with the error class when the hook cannot be reached" do
    ENV["NETLIFY_AMBROS_BUILD_HOOK_URL"] = hook_url
    ENV["MODE"] = "import"
    ENV["CMS_PROMOTE_PATH"] = "/tmp/synthetic-promote-bundle.json"
    NetlifyRebuildHookService.http_poster = ->(**) { raise Net::OpenTimeout }

    task = Rake::Task["cms:promote_content"]
    task.reenable
    expect { task.invoke }
      .to output(/CMS evergreen import complete/).to_stdout
      .and output(/status=error error_class=Net::OpenTimeout/).to_stderr
  end

  it "never rebuilds when the seed load fails" do
    ENV["NETLIFY_AMBROS_BUILD_HOOK_URL"] = hook_url
    allow(CmsSeedBundleLoader).to receive(:load!).and_raise(ArgumentError, "bad bundle")

    task = Rake::Task["cms:load_seed_bundle"]
    task.reenable
    expect { task.invoke }.to raise_error(ArgumentError)
    expect(posts).to be_empty
  end
end
