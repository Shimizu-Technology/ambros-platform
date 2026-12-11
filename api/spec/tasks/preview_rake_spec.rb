require "rails_helper"
require "rake"

# p2.08: preview:purge_pii refuses production on either signal, before it reads or deletes anything.
RSpec.describe "preview:purge_pii" do
  before(:all) do
    Rake.application = Rake::Application.new
    Rake.application.rake_require("tasks/preview", [ Rails.root.join("lib").to_s ])
    Rake::Task.define_task(:environment)
  end

  around do |example|
    original = %w[PLATFORM_MODE PURGE_ALL].index_with { |key| ENV[key] }
    example.run
  ensure
    original.each { |key, value| ENV[key] = value }
  end

  let!(:member) { create_active_member!(demo_phone(31)).tap { |m| grant_points!(m, 40) } }

  def set_marker(environment)
    PlatformRuntimeMarker.delete_all
    PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: environment)
  end

  def run_task
    task = Rake::Task["preview:purge_pii"]
    task.reenable
    task.invoke
  end

  def expect_nothing_deleted
    expect(ConsumerAccount.exists?(member.id)).to be(true)
    expect(RewardLedgerEntry.where(consumer_account_id: member.id).count).to eq(1)
    expect(RewardQrCode.where(claimed_by_consumer_id: member.id).count).to eq(1)
  end

  it "refuses when PLATFORM_MODE=production, even on a preview database" do
    set_marker("preview")
    ENV["PLATFORM_MODE"] = "production"
    ENV["PURGE_ALL"] = "true"
    expect(PreviewPiiPurgeJob).not_to receive(:perform_now)

    expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError, /preview:purge_pii/)
    expect_nothing_deleted
  end

  it "refuses on a production database, even when PLATFORM_MODE says preview" do
    set_marker("production")
    ENV["PLATFORM_MODE"] = "preview"
    ENV["PURGE_ALL"] = "true"
    expect(PreviewPiiPurgeJob).not_to receive(:perform_now)

    expect { run_task }.to raise_error(PlatformMode::ProductionRefusalError, /platform_runtime_markers="production"/)
    expect_nothing_deleted
  end

  it "runs the full cascade on a preview database in preview mode and prints the counts" do
    set_marker("preview")
    ENV["PLATFORM_MODE"] = "preview"
    ENV["PURGE_ALL"] = "true"

    expect { run_task }.to output(/consumer_accounts=1 .*reward_ledger_entries=1 reward_redemptions=0 consent_events=0 reward_qr_codes_reset=1 purge_all=true/).to_stdout
    expect(ConsumerAccount.exists?(member.id)).to be(false)
  end
end
