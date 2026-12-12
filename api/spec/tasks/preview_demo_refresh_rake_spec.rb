require "rails_helper"
require "rake"

# preview:demo_refresh refuses production on either signal, before it reads or changes anything.
RSpec.describe "preview:demo_refresh" do
  before(:all) do
    Rake.application = Rake::Application.new
    # load, not rake_require: rake_require skips a file another task spec already required.
    load Rails.root.join("lib/tasks/preview.rake").to_s
    Rake::Task.define_task(:environment)
  end

  around do |example|
    original = ENV["PLATFORM_MODE"]
    example.run
  ensure
    ENV["PLATFORM_MODE"] = original
  end

  def set_marker(environment)
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: environment)
  end

  def run_task
    task = Rake::Task["preview:demo_refresh"]
    task.reenable
    task.invoke
  end

  it "refuses when PLATFORM_MODE=production, even on a preview database" do
    set_marker("preview")
    ENV["PLATFORM_MODE"] = "production"
    expect(PreviewDemoRefresh).not_to receive(:call)

    expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError, /preview:demo_refresh/)
  end

  it "refuses on a production database, even when PLATFORM_MODE says preview" do
    set_marker("production")
    ENV["PLATFORM_MODE"] = "preview"
    expect(PreviewDemoRefresh).not_to receive(:call)

    expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError, /platform_runtime_markers="production"/)
  end

  it "runs the refresh on a preview database in preview mode" do
    set_marker("preview")
    ENV["PLATFORM_MODE"] = "preview"
    expect(PreviewDemoRefresh).to receive(:call)

    run_task
  end
end
