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

  it "doesn't rebuild the Ambros website when only the limit changes" do
    expect(NetlifyRebuildHookService).not_to receive(:trigger_debounced)
    save(owner, 300)
    expect(response).to have_http_status(:ok)
  end
end
