require "rails_helper"
require "rake"

RSpec.describe "qa_agents:verify" do
  before(:all) do
    Rake.application = Rake::Application.new
    Rake.application.rake_require("tasks/qa_agents", [ Rails.root.join("lib").to_s ])
    Rake::Task.define_task(:environment)
  end

  around do |example|
    original = ENV["PATTERN"]
    example.run
  ensure
    ENV["PATTERN"] = original
  end

  before do
    allow(PlatformMode).to receive(:current).and_return("preview")
    allow(PlatformRuntimeMarker).to receive(:current_environment).and_return("preview")
    role = custom_role!("QA rake demo", "ambros.announcements" => "manage", "admin.audit_logs" => "view")
    staff_with_roles!(role).update!(email: "rake-agent+qa-one@example.test")
  end

  def run_task(*args)
    task = Rake::Task["qa_agents:verify"]
    task.reenable
    task.invoke(*args)
  end

  it "prints the lines and ends with QA_AGENTS_OK=yes, taking the pattern as an argument" do
    expect { run_task("rake-agent+qa-%@example.test") }
      .to output(/roles="QA rake demo" active=yes sensitive=admin\.audit_logs:view\nmatches=1 active=1\nQA_AGENTS_OK=yes\n\z/).to_stdout
  end

  it "takes the pattern from PATTERN" do
    ENV["PATTERN"] = "rake-agent+qa-%@example.test"

    expect { run_task }.to output(/QA_AGENTS_OK=yes\n\z/).to_stdout
  end

  it "prints each failure, ends with QA_AGENTS_OK=no and exits non-zero" do
    ENV["PATTERN"] = "%"

    expect { run_task }.to raise_error(SystemExit) { |error| expect(error.status).to eq(1) }
      .and output("FAIL  pattern must contain +qa-\nQA_AGENTS_OK=no\n").to_stdout
  end
end
