require "rails_helper"

RSpec.describe NetlifyRebuildHookService do
  include ActiveJob::TestHelper

  let(:valid_hook_url) { "https://api.netlify.com/build_hooks/synthetic123456" }
  let(:env) { { "NETLIFY_AMBROS_BUILD_HOOK_URL" => valid_hook_url } }
  let(:calls) { [] }

  before do
    travel_to Time.utc(2026, 12, 15, 2)
    described_class.http_poster = ->(uri:, reason:) { calls << [ uri.to_s, reason ] }
    clear_enqueued_jobs
  end

  def schedule
    described_class.trigger_debounced(reason: "SiteSetting", env: env)
  end

  def run_job(token)
    described_class.execute_debounced(trigger_token: token, env: env)
  end

  def import
    described_class.rebuild_after_import(reason: "cms:load_seed_bundle", env: env) { schedule }
  end

  it "does no work with a blank URL, including during a preview refresh" do
    env["NETLIFY_AMBROS_BUILD_HOOK_URL"] = " "
    expect(schedule[:status]).to eq(:unconfigured)
    expect(import[:status]).to eq(:unconfigured)
    expect(DebounceToken.read(described_class::STATE_KEY)).to be_nil
    expect(enqueued_jobs).to be_empty
    expect(calls).to be_empty
  end

  it "drops a pending build when disabled and permits a fresh job after re-enabling" do
    pending = schedule
    env["NETLIFY_AMBROS_BUILD_HOOK_URL"] = ""
    travel 15.minutes
    expect(run_job(pending[:trigger_token])[:status]).to eq(:unconfigured)
    expect(calls).to be_empty
    env["NETLIFY_AMBROS_BUILD_HOOK_URL"] = valid_hook_url
    expect(schedule.fetch(:trigger_token)).not_to eq(pending[:trigger_token])
  end

  it "rejects malformed URLs, non-HTTPS and untrusted hosts" do
    %w[http://api.netlify.com/build_hooks/abc https://evil.example.com/build_hooks/abc
       https://api.netlify.com.evil.test/build_hooks/abc https://api.netlify.com/ invalid].each do |url|
      env["NETLIFY_AMBROS_BUILD_HOOK_URL"] = url
      expect(schedule[:status]).to eq(:invalid_url)
      expect(import[:status]).to eq(:invalid_url)
    end
    expect(enqueued_jobs).to be_empty
    expect(calls).to be_empty
  end

  it "ignores live lists, sitemap-only records and unknown callers" do
    %w[CuratedEvent HistoryMilestone CommunityInitiative Branch Brand JobPosting Announcement
       ContactDesk LeadershipProfile HeroMosaicTile Other].each do |model|
      expect(described_class.trigger_debounced(reason: model, env: env)[:status]).to eq(:irrelevant)
    end
    expect(enqueued_jobs).to be_empty
  end

  describe "committed changes" do
    let!(:settings) { SiteSetting.ensure_defaults! }

    before do
      allow(ENV).to receive(:[]).and_call_original
      allow(ENV).to receive(:[]).with("NETLIFY_AMBROS_BUILD_HOOK_URL").and_return(valid_hook_url)
    end

    %w[hero_eyebrow hero_headline hero_subheadline hero_then_label hero_now_label hero_mosaic_caption
       then_now_heading then_now_lede then_caption_title then_caption_text now_caption_title now_caption_text
       responsible_drinking_notice applicant_privacy_notice eeo_statement footer_greeting].each do |field|
      it "schedules a build for #{field}" do
        expect { settings.update!(field => "Synthetic page copy") }
          .to have_enqueued_job(NetlifyRebuildHookJob).at(15.minutes.from_now)
        expect(calls).to be_empty
      end
    end

    it "schedules a build for homepage company cards" do
      cards = settings.ordered_company_cards
      cards.first["detail"] = "Synthetic detail"
      expect { settings.update!(company_cards: cards) }.to have_enqueued_job(NetlifyRebuildHookJob)
    end

    it "ignores live settings, timestamp-only updates, unchanged saves and rolled-back edits" do
      settings.update!(team_media_caption: "Team", terms_markdown: "New terms", privacy_markdown: "New policy",
                       accommodation_contact: "Ask the team", current_terms_markdown: "New app terms")
      settings.touch
      settings.save!
      settings.transaction(requires_new: true) do
        settings.update!(hero_headline: "Rolled back")
        raise ActiveRecord::Rollback
      end
      expect(enqueued_jobs).to be_empty
    end

    it "never schedules on creating, editing or deleting an Ambros event" do
      event = CuratedEvent.create!(slug: "synthetic-event", site_scope: "ambros", title: "Synthetic",
                                   starts_at: 1.day.from_now, summary: "A test event", active: true)
      event.update!(title: "New title", slug: "new-event")
      event.destroy!
      expect(enqueued_jobs).to be_empty
    end
  end

  it "allows two attempts by default and logs and skips further work, even with malformed configuration" do
    expect(import[:status]).to eq(:ok)
    env["NETLIFY_AMBROS_DAILY_CAP"] = "bad"
    expect(import[:status]).to eq(:ok)
    expect(Rails.logger).to receive(:warn).with(/Daily cap 2 reached for 2026-12-15 Pacific\/Guam/)
    expect(schedule[:status]).to eq(:capped)
    expect(enqueued_jobs.size).to eq(1)
    expect(calls.size).to eq(2)
  end

  it "shares the cap across imports and jobs, resetting at Guam midnight even within one UTC day" do
    env["NETLIFY_AMBROS_DAILY_CAP"] = "1"
    travel_to Time.utc(2026, 12, 15, 13, 30)
    expect(import[:status]).to eq(:ok)
    expect(schedule[:status]).to eq(:capped)
    travel 15.minutes
    pending = schedule
    travel 15.minutes
    expect(run_job(pending.fetch(:trigger_token))[:status]).to eq(:ok)
    expect(schedule[:status]).to eq(:capped)
    expect(calls).to eq([ [ valid_hook_url, "cms:load_seed_bundle" ], [ valid_hook_url, "SiteSetting" ] ])
  end

  it "rechecks the cap at execution and consumes the job without retrying when capped" do
    token = schedule.fetch(:trigger_token)
    travel 15.minutes
    env["NETLIFY_AMBROS_DAILY_CAP"] = "0"
    expect(run_job(token)[:status]).to eq(:capped)
    env["NETLIFY_AMBROS_DAILY_CAP"] = "1"
    expect(run_job(token)[:status]).to eq(:superseded)
    expect(calls).to be_empty
  end

  it "reserves the slot before a network timeout and logs only the exception class" do
    env["NETLIFY_AMBROS_DAILY_CAP"] = "1"
    described_class.http_poster = ->(**) { raise Net::OpenTimeout, "secret-token-should-not-log" }
    expect(Rails.logger).to receive(:error).with("[NetlifyRebuildHookService] Rebuild hook failed: Net::OpenTimeout")
    token = schedule.fetch(:trigger_token)
    travel 15.minutes
    expect(run_job(token)).to eq({ triggered: false, status: :error, error_class: "Net::OpenTimeout" })
    expect(schedule[:status]).to eq(:capped)
  end

  it "retains the scheduled fallback on import failure and counts both attempts" do
    token = schedule.fetch(:trigger_token)
    described_class.http_poster = ->(**) { 503 }
    expect(import).to eq({ triggered: false, status: :http_error, http_status: 503 })
    described_class.http_poster = ->(**) { 200 }
    travel 15.minutes
    expect(run_job(token)[:status]).to eq(:ok)
    expect(schedule[:status]).to eq(:capped)
  end

  it "preserves edits made while a synchronous POST is in flight" do
    token = schedule.fetch(:trigger_token)
    described_class.http_poster = ->(**) { schedule; 200 }
    expect(import[:status]).to eq(:ok)
    described_class.http_poster = ->(**) { 200 }
    travel 15.minutes
    expect(run_job(token)[:status]).to eq(:ok)
  end
end
