require "rails_helper"

RSpec.describe "Legacy printed Rewards codes", type: :request do
  let(:owner) { staff_with_roles!("owner") }
  let(:member) { create_active_member!(demo_phone(1)) }
  let(:other) { create_active_member!(demo_phone(2)) }
  let(:raw) { "SYN-aBc123456789" }
  let(:policy) { "single_use" }
  let(:csv) do
    "code,batch_id,points,valid_from,valid_until,use_policy\n" \
      "#{raw},demo,35,#{1.day.ago.utc.iso8601},#{1.day.from_now.utc.iso8601},#{policy}\n"
  end

  before { configure_test_clerk_jwks! }

  around do |example|
    previous = Rack::Attack.cache.store
    Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
    example.run
  ensure
    Rack::Attack.cache.store = previous
  end

  def upload(data = csv, user: owner, dry_run: false)
    post "/api/v1/admin/legacy_reward_imports", params: { csv: data, dry_run: dry_run }.to_json,
         headers: json_headers(staff_headers(user, mfa: true))
  end

  def claim(value = raw, account: member, ip: "203.0.113.1")
    post "/api/v1/rewards/claims", params: { code: value, source: "legacy" }.to_json,
         headers: json_headers(bearer(member_access_token(account))).merge("REMOTE_ADDR" => ip)
  end

  it "requires an Owner, defaults to preview, imports once and audits counts without codes" do
    upload(user: staff_with_roles!("current-guam-marketing"))
    expect(response).to have_http_status(:forbidden)
    upload(dry_run: nil)
    expect(response.parsed_body).to include("new_codes" => 1, "dry_run" => true)
    expect(LegacyRewardBatch.count).to eq(0)
    upload
    expect(response.parsed_body).to include("new_codes" => 1, "dry_run" => false)
    upload
    expect(response.parsed_body).to include("new_codes" => 0, "unchanged" => 1)
    expect(LegacyRewardCode.sole.code_hmac_hash).to eq(RewardQrToken.digest("legacy:v1:#{raw}"))
    logs = AuditLog.where(action: "legacy_rewards.import", actor_staff_user_id: owner.id)
    expect(logs.count).to eq(3)
    expect(logs.to_json + response.body).not_to include(raw)
  end

  it "rejects invalid codes and conflicting terms or reassignment atomically" do
    upload(csv + "bad,row\n")
    expect(response).to have_http_status(:unprocessable_content)
    expect(LegacyRewardCode.count).to eq(0)
    upload
    [ csv.sub("35,", "20,"), csv.sub("demo", "another"), csv.sub(raw, "wrong") ].each do |bad|
      upload(bad)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.body).not_to include(raw)
    end
    expect(LegacyRewardBatch.sole.points).to eq(35)
  end

  it "credits the ledger once, even after a re-import" do
    upload
    claim
    expect(response.parsed_body).to include("points_earned" => 35, "balance" => 35)
    expect(response.body).not_to include(raw)
    upload
    claim
    expect(response).to have_http_status(:conflict)
    claim(account: other)
    expect(response).to have_http_status(:conflict)
    expect(RewardLedgerEntry.sole).to have_attributes(entry_kind: "legacy_code_claim", delta_points: 35)
    expect(MemberRewardsHistory.new(member).page.first.first[:title]).to include("printed Rewards")
  end

  it "enforces the use key in Postgres even if application checks are bypassed" do
    upload
    claim
    duplicate = RewardLedgerEntry.sole.dup
    duplicate.consumer_account = other
    expect do
      RewardLedgerEntry.transaction(requires_new: true) { duplicate.save! }
    end.to raise_error(ActiveRecord::RecordNotUnique)
  end

  it "accepts both policies in one CSV and honors the inclusive start" do
    data = csv + csv.lines.last.sub(raw, "SYN-000000000002").sub("demo", "second").sub("single_use", "per_member_once")
    upload(data)
    expect(response.parsed_body).to include("batches" => 2, "new_codes" => 2)
    travel_to(LegacyRewardBatch.find_by!(reference: "second").valid_from) { claim("SYN-000000000002") }
    expect(response).to have_http_status(:ok)
  end

  context "per-member codes" do
    let(:policy) { "per_member_once" }

    it "allows different members once each" do
      upload
      claim
      expect(response).to have_http_status(:ok)
      claim
      expect(response).to have_http_status(:conflict)
      claim(account: other)
      expect(response).to have_http_status(:ok)
      expect(RewardLedgerEntry.count).to eq(2)
    end
  end

  it "distinguishes malformed and expired codes, hiding absent and future batches behind one reply" do
    claim("bad")
    expect(response.parsed_body["code"]).to eq("qr_code_not_found")
    claim
    missing = response.parsed_body
    expect(missing["code"]).to eq("legacy_unavailable")
    upload
    claim(raw.upcase)
    expect(response.parsed_body).to eq(missing)
    batch = LegacyRewardBatch.sole
    travel_to(batch.valid_from - 1.second) { claim }
    expect(response.parsed_body).to eq(missing)
    travel_to(batch.valid_until) { claim }
    expect(response).to have_http_status(:gone)
    expect(RewardLedgerEntry.count).to eq(0)
  end

  it "limits attempts across IPs per member and across members per IP" do
    upload
    limit = Rack::Attack::REWARDS_THROTTLES.fetch("rewards/claims/ip").last
    limit.times { claim("bad") }
    expect(response).to have_http_status(:not_found)
    claim(ip: "203.0.113.2")
    expect(response).to have_http_status(:too_many_requests)
    claim(account: other)
    expect(response).to have_http_status(:too_many_requests)
    expect(RewardLedgerEntry.count).to eq(0)
  end
end
