require "rails_helper"

RSpec.describe NetlifyRebuildHookService do
  include ActiveJob::TestHelper

  let(:valid_hook_url) { "https://api.netlify.com/build_hooks/synthetic123456" }

  around do |example|
    original_adapter = ActiveJob::Base.queue_adapter
    ActiveJob::Base.queue_adapter = :test
    clear_enqueued_jobs
    clear_performed_jobs
    example.run
  ensure
    clear_enqueued_jobs
    clear_performed_jobs
    ActiveJob::Base.queue_adapter = original_adapter
  end

  it "no-ops cleanly when NETLIFY_AMBROS_BUILD_HOOK_URL is blank" do
    calls = []
    described_class.http_poster = ->(**kwargs) { calls << kwargs }

    result = described_class.trigger_debounced(reason: "Brand", env: { "NETLIFY_AMBROS_BUILD_HOOK_URL" => "" })
    expect(result).to eq({ triggered: false, status: :unconfigured })
    expect(enqueued_jobs).to be_empty
    expect(calls).to be_empty
  end

  it "refuses non-HTTPS URLs and non-api.netlify.com hosts without enqueueing a job" do
    calls = []
    described_class.http_poster = ->(**kwargs) { calls << kwargs }

    [
      "http://api.netlify.com/build_hooks/abc",
      "https://evil.example.com/build_hooks/abc",
      "https://api.netlify.com.evil.test/build_hooks/abc",
      "https://api.netlify.com/",
      "not a url"
    ].each do |bad_url|
      result = described_class.trigger_debounced(
        reason: "Brand",
        env: { "NETLIFY_AMBROS_BUILD_HOOK_URL" => bad_url }
      )
      expect(result).to eq({ triggered: false, status: :invalid_url })
    end

    expect(enqueued_jobs).to be_empty
    expect(calls).to be_empty
  end

  it "uses async trailing debounce via Rails.cache: never posts synchronously, coalesces rapid edits, and fires only the latest job" do
    memory_cache = ActiveSupport::Cache::MemoryStore.new
    allow(Rails).to receive(:cache).and_return(memory_cache)

    calls = []
    described_class.http_poster = ->(uri:, reason:) { calls << { uri: uri.to_s, reason: reason } }

    first = described_class.trigger_debounced(
      reason: "Announcement",
      env: { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url }
    )
    second = described_class.trigger_debounced(
      reason: "Brand",
      env: { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url }
    )

    expect(first[:status]).to eq(:enqueued)
    expect(second[:status]).to eq(:enqueued)
    expect(second[:trigger_token]).not_to eq(first[:trigger_token])

    # Zero synchronous HTTP requests during trigger_debounced
    expect(calls).to be_empty
    expect(enqueued_jobs.size).to eq(2)
    expect(enqueued_jobs.all? { |j| j["job_class"] == "NetlifyRebuildHookJob" }).to be(true)

    # First (superseded) job is a clean no-op
    first_exec = described_class.execute_debounced(
      trigger_token: first[:trigger_token],
      reason: "Announcement",
      env: { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url }
    )
    expect(first_exec).to eq({ triggered: false, status: :superseded })
    expect(calls).to be_empty

    # Latest job fires the Netlify rebuild POST with the final edit
    second_exec = described_class.execute_debounced(
      trigger_token: second[:trigger_token],
      reason: "Brand",
      env: { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url }
    )
    expect(second_exec).to eq({ triggered: true, status: :ok })
    expect(calls).to eq([ { uri: valid_hook_url, reason: "Brand" } ])
  end

  it "executes via NetlifyRebuildHookJob#perform and rescues HTTP/network errors without leaking secrets" do
    described_class.http_poster = ->(**) { raise Net::OpenTimeout, "secret-token-should-not-log" }
    logged = []
    allow(Rails.logger).to receive(:error) { |msg| logged << msg }

    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("NETLIFY_AMBROS_BUILD_HOOK_URL").and_return(valid_hook_url)

    enqueued = described_class.trigger_debounced(reason: "SiteSetting")
    expect(enqueued[:status]).to eq(:enqueued)

    result = NetlifyRebuildHookJob.perform_now(
      trigger_token: enqueued[:trigger_token],
      trigger_reason: "SiteSetting"
    )

    expect(result).to eq({ triggered: false, status: :error, error_class: "Net::OpenTimeout" })
    expect(logged.join("\n")).to include("Net::OpenTimeout")
    expect(logged.join("\n")).not_to include("secret-token-should-not-log")
    expect(logged.join("\n")).not_to include("synthetic123456")
  end

  it "enqueues NetlifyRebuildHookJob via real after_commit when saving a CMS model record (and wires all 8 public CMS models)" do
    [
      SiteSetting,
      HistoryMilestone,
      CommunityInitiative,
      CuratedEvent,
      Branch,
      Brand,
      JobPosting,
      Announcement,
      ContactDesk,
      LeadershipProfile
    ].each do |model_class|
      expect(model_class.included_modules).to include(TriggersNetlifyRebuild)
    end

    http_calls = []
    described_class.http_poster = ->(**kwargs) { http_calls << kwargs }

    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("NETLIFY_AMBROS_BUILD_HOOK_URL").and_return(valid_hook_url)

    expect do
      HistoryMilestone.create!(
        era_slug: "after-commit-hook-test",
        year_label: "1949",
        stop_location: "East Hagatna",
        title: "Real After Commit Hook Test",
        body: "Verifies real after_commit enqueues NetlifyRebuildHookJob asynchronously.",
        sort_order: 99
      )
    end.to have_enqueued_job(NetlifyRebuildHookJob).with(
      hash_including(trigger_reason: "HistoryMilestone")
    )

    # Confirm ZERO synchronous HTTP POST happened during model save
    expect(http_calls).to be_empty
  end
  describe ".execute_now" do
    it "posts synchronously with no debounce and supersedes any pending debounced trigger" do
      calls = []
      described_class.http_poster = ->(uri:, reason:) { calls << { uri: uri.to_s, reason: reason } }
      env = { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url }

      pending = described_class.trigger_debounced(reason: "MediaAsset", env: env)
      expect(calls).to be_empty

      result = described_class.execute_now(reason: "cms:load_seed_bundle", env: env)
      expect(result).to eq({ triggered: true, status: :ok })
      expect(calls).to eq([ { uri: valid_hook_url, reason: "cms:load_seed_bundle" } ])

      # A debounced job that survives the one-off process is now a no-op, not a second build.
      superseded = described_class.execute_debounced(
        trigger_token: pending[:trigger_token], reason: "MediaAsset", env: env
      )
      expect(superseded).to eq({ triggered: false, status: :superseded })
      expect(calls.size).to eq(1)
    end

    it "no-ops when unconfigured and refuses hosts other than api.netlify.com" do
      calls = []
      described_class.http_poster = ->(**kwargs) { calls << kwargs }

      expect(described_class.execute_now(env: { "NETLIFY_AMBROS_BUILD_HOOK_URL" => " " }))
        .to eq({ triggered: false, status: :unconfigured })
      expect(described_class.execute_now(env: { "NETLIFY_AMBROS_BUILD_HOOK_URL" => "https://evil.example.com/build_hooks/x" }))
        .to eq({ triggered: false, status: :invalid_url })
      expect(calls).to be_empty
    end

    it "rescues network errors and reports the error class only" do
      described_class.http_poster = ->(**) { raise Net::ReadTimeout }
      result = described_class.execute_now(env: { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url })
      expect(result).to eq({ triggered: false, status: :error, error_class: "Net::ReadTimeout" })
    end

    it "reports a non-2xx hook response as :http_error and keeps the pending debounce token" do
      described_class.http_poster = ->(**) { 503 }
      env = { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url }
      pending = described_class.trigger_debounced(reason: "MediaAsset", env: env)

      result = described_class.execute_now(reason: "cms:load_seed_bundle", env: env)
      expect(result).to eq({ triggered: false, status: :http_error, http_status: 503 })

      # The failed rebuild leaves the queued debounced job able to fire.
      described_class.http_poster = ->(**) { 200 }
      retry_result = described_class.execute_debounced(
        trigger_token: pending[:trigger_token], reason: "MediaAsset", env: env
      )
      expect(retry_result).to eq({ triggered: true, status: :ok })
    end

    it "keeps a debounce token queued during the POST, clearing only the snapshot it started with" do
      env = { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url }
      first = described_class.trigger_debounced(reason: "Brand", env: env)
      newer = nil
      described_class.http_poster = lambda do |**|
        # A newer edit lands while the synchronous rebuild is in flight.
        newer ||= described_class.trigger_debounced(reason: "Announcement", env: env)
        200
      end

      expect(described_class.execute_now(reason: "cms:promote_content import", env: env))
        .to eq({ triggered: true, status: :ok })

      expect(
        described_class.execute_debounced(trigger_token: first[:trigger_token], env: env)
      ).to eq({ triggered: false, status: :superseded })
      expect(
        described_class.execute_debounced(trigger_token: newer[:trigger_token], env: env)
      ).to eq({ triggered: true, status: :ok })
    end

    it "treats a non-2xx response from the debounced job as :http_error too" do
      described_class.http_poster = ->(**) { 500 }
      env = { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url }
      pending = described_class.trigger_debounced(reason: "Brand", env: env)
      expect(
        described_class.execute_debounced(trigger_token: pending[:trigger_token], env: env)
      ).to eq({ triggered: false, status: :http_error, http_status: 500 })
    end
  end
end
