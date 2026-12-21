require "rails_helper"

# Slice TB-dash: the Rewards daily points limit on /admin/reward_rules (`current.rewards_catalog`).
# Blank by default; `view` reads it, `manage` changes it, every change is in the activity log, and
# the homepage and legal endpoints can't touch it (nor this one theirs).
RSpec.describe "Admin Rewards rules", type: :request do
  let!(:owner) { staff_with_roles!("owner") }
  let!(:marketing) { staff_with_roles!("current-guam-marketing") }
  let!(:read_only) { staff_with_roles!("read-only") }
  let!(:inquiries) { staff_with_roles!("inquiries-desk") }

  before do
    configure_test_clerk_jwks!
    SiteSetting.ensure_defaults!
  end

  def save(user, value)
    patch "/api/v1/admin/reward_rules", params: { reward_rules: { rewards_daily_points_cap: value } }, as: :json,
                                        headers: staff_headers(user, mfa: true)
  end

  it "starts blank and is read by anyone who can see the Rewards shop" do
    [ owner, marketing, read_only ].each do |user|
      get "/api/v1/admin/reward_rules", headers: staff_headers(user, mfa: true)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("reward_rules", "rewards_daily_points_cap")).to be_nil
    end
    get "/api/v1/admin/reward_rules", headers: staff_headers(inquiries, mfa: true)
    expect(response).to have_http_status(:forbidden)
  end

  it "lets the marketing lead set and clear the limit, logging the old and new values" do
    save(marketing, 1200)
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body.dig("reward_rules", "rewards_daily_points_cap")).to eq(1200)
    expect(SiteSetting.rewards_daily_points_cap).to eq(1200)
    log = AuditLog.where(action: "reward_rules.updated").last
    expect(log.metadata_json).to include("previous_daily_points_cap" => "none", "new_daily_points_cap" => 1200)
    expect(AuditLogPresenter.present([ log ]).first[:summary]).to end_with("changed the Rewards daily points limit from no limit to 1,200 points")

    save(owner, nil)
    expect(response).to have_http_status(:ok)
    expect(SiteSetting.rewards_daily_points_cap).to be_nil
    cleared = AuditLog.where(action: "reward_rules.updated").last
    expect(AuditLogPresenter.present([ cleared ]).first[:summary]).to end_with("from 1,200 points to no limit")
  end

  it "refuses a change without manage, and a limit that isn't a whole number of points" do
    save(read_only, 500)
    expect(response).to have_http_status(:forbidden)
    [ 0, -5, 2.5, 2_000_000, "lots" ].each do |value|
      save(owner, value)
      expect(response).to have_http_status(:unprocessable_content), "accepted #{value.inspect}"
    end
    expect(SiteSetting.rewards_daily_points_cap).to be_nil
  end

  it "keeps the limit off the homepage and legal endpoints, and their fields off this one" do
    headers = staff_headers(owner, mfa: true)
    patch "/api/v1/admin/homepage", params: { rewards_daily_points_cap: 5 }, as: :json, headers: headers
    expect(response.parsed_body["code"]).to eq("site_settings_column_forbidden")
    patch "/api/v1/admin/site_settings", params: { rewards_daily_points_cap: 5 }, as: :json, headers: headers
    expect(response.parsed_body["code"]).to eq("site_settings_column_forbidden")
    patch "/api/v1/admin/reward_rules", params: { terms_markdown: "Synthetic" }, as: :json, headers: headers
    expect(response.parsed_body["code"]).to eq("site_settings_column_forbidden")
    expect(SiteSetting.rewards_daily_points_cap).to be_nil
  end

  describe "store visit rules (slice R4)" do
    def save_rules(user, **rules)
      patch "/api/v1/admin/reward_rules", params: { reward_rules: rules }, as: :json, headers: staff_headers(user, mfa: true)
    end

    it "starts at today's defaults and saves a change with the old and new values in the log" do
      get "/api/v1/admin/reward_rules", headers: staff_headers(read_only, mfa: true)
      expect(response.parsed_body["reward_rules"]).to include(
        "rewards_visit_window_minutes" => 120, "rewards_visit_days_ahead" => 21, "rewards_visit_same_day" => false,
        "rewards_visit_lead_minutes" => 0, "rewards_missed_visit_policy" => "refund"
      )

      save_rules(marketing, rewards_visit_window_minutes: 90, rewards_visit_days_ahead: 14, rewards_visit_same_day: true,
                            rewards_missed_visit_policy: "hold")
      expect(response).to have_http_status(:ok)
      rules = StoreVisitRules.current
      expect([ rules.window_minutes, rules.days_ahead, rules.same_day, rules.lead_minutes, rules.missed_policy ])
        .to eq([ 90, 14, true, 0, "hold" ])
      log = AuditLog.where(action: "reward_rules.updated").last
      expect(log.metadata_json["visit_rules"]).to eq(
        "visit_window_minutes" => { "from" => 120, "to" => 90 }, "visit_days_ahead" => { "from" => 21, "to" => 14 },
        "visit_same_day" => { "from" => false, "to" => true }, "missed_visit_policy" => { "from" => "refund", "to" => "hold" }
      )
      expect(AuditLogPresenter.present([ log ]).first[:summary]).to end_with(
        "changed the Rewards store visit rules: visit windows 2 h → 90 min, days ahead 21 → 14, " \
        "same-day booking off → on, missed visits points back → points held"
      )
    end

    it "refuses values outside the ranges, and a change without manage" do
      save_rules(read_only, rewards_visit_days_ahead: 7)
      expect(response).to have_http_status(:forbidden)
      [ { rewards_visit_window_minutes: 20 }, { rewards_visit_window_minutes: 100 }, { rewards_visit_window_minutes: 600 },
        { rewards_visit_days_ahead: 0 }, { rewards_visit_days_ahead: 61 }, { rewards_visit_lead_minutes: -1 },
        { rewards_visit_lead_minutes: 2000 }, { rewards_missed_visit_policy: "forget" },
        { rewards_visit_same_day: "maybe" } ].each do |bad|
        save_rules(owner, **bad)
        expect(response).to have_http_status(:unprocessable_content), "accepted #{bad.inspect}"
      end
      expect(StoreVisitRules.current.as_json).to eq(StoreVisitRules::DEFAULTS)
    end

    it "refuses same-day input that isn't plainly on or off, whatever is saved now" do
      # "off" casts to false and "maybe" to true: each matches one saved value, and is still refused.
      [ false, true ].each do |saved|
        visit_rules!(same_day: saved)
        [ "maybe", "off", "", nil, [], {}, [ true ] ].each do |bad|
          save_rules(owner, rewards_visit_same_day: bad)
          expect(response).to have_http_status(:unprocessable_content), "accepted #{bad.inspect} while #{saved}"
          expect(response.parsed_body.dig("details", "rewards_visit_same_day")).to be_present
          expect(SiteSetting.current.reload.rewards_visit_same_day).to be(saved)
        end
      end
      save_rules(owner, rewards_visit_same_day: false)
      expect(response).to have_http_status(:ok)
      expect(StoreVisitRules.current.same_day).to be(false)
    end

    it "doesn't rebuild the Ambros website for a visit rule change" do
      expect(NetlifyRebuildHookService).not_to receive(:trigger_debounced)
      save_rules(owner, rewards_visit_lead_minutes: 30)
      expect(response).to have_http_status(:ok)
    end
  end

  it "doesn't rebuild the Ambros website when only the limit changes" do
    expect(NetlifyRebuildHookService).not_to receive(:trigger_debounced)
    save(owner, 300)
    expect(response).to have_http_status(:ok)
  end
end
