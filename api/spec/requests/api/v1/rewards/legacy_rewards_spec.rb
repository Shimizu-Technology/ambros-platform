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

  it "rejects anonymous, QA, read-only and unverified Owner requests to import or void" do
    require_staff_mfa!
    upload
    qa = custom_role!("QA demo", "admin.audit_logs" => "view")
    [ [ {}, :unauthorized ], [ staff_headers(staff_with_roles!(qa)), :forbidden ],
      [ staff_headers(staff_with_roles!("read-only")), :forbidden ],
      [ staff_headers(owner, mfa: false), :forbidden ] ].each do |headers, status|
      post "/api/v1/admin/legacy_reward_imports", params: { csv: csv, dry_run: false }.to_json, headers: json_headers(headers)
      expect(response).to have_http_status(status)
      post "/api/v1/admin/legacy_reward_batches/demo/void", headers: json_headers(headers)
      expect(response).to have_http_status(status)
    end
    expect(LegacyRewardBatch.sole.voided_at).to be_nil
    expect(AuditLog.where(action: %w[legacy_rewards.import legacy_rewards.void]).count).to eq(1)
  end

  it "rejects syntax errors, wrong headers, empty input, reversed windows, out-of-range points and oversized imports" do
    bad_window = csv.sub(/,\d{4}-/, ",9999-")
    [ csv + '"', csv.sub("code,", "value,"), "", csv.lines.first, bad_window,
      csv.sub(",35,", ",0,"), csv.sub(",35,", ",1001,") ].each do |bad|
      upload(bad)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.body).not_to include(raw)
    end
    upload(csv.ljust(LegacyRewardImport::MAX_BYTES + 1))
    expect(response).to have_http_status(:content_too_large)
    expect(response.body).not_to include(raw)
    expect(LegacyRewardBatch.count).to eq(0)
  end

  it "voids once as Owner, records both actions under Rewards, and blocks claims after re-import" do
    upload
    batch = LegacyRewardBatch.sole
    2.times do
      post "/api/v1/admin/legacy_reward_batches/demo/void", headers: json_headers(staff_headers(owner))
      expect(response).to have_http_status(:no_content)
    end
    expect(batch.reload.voided_at).to be_present
    events = AuditLog.where(action: %w[legacy_rewards.import legacy_rewards.void])
    expect(AuditLogVocabulary.scope_for_area(events, "rewards").count).to eq(2)
    expect(AuditLogVocabulary.scope_for_area(events, "system")).to be_empty
    events.each { |event| expect(AuditLogVocabulary.area_for(event.action).key).to eq("rewards") }
    expect(events.find_by!(action: "legacy_rewards.void")).to have_attributes(actor_staff_user_id: owner.id, target_id: batch.id.to_s)
    upload
    claim
    expect(response).to have_http_status(:gone)
    expect(response.parsed_body["code"]).to eq("qr_code_void")
    expect(RewardLedgerEntry.count).to eq(0)
  end

  it "folds only configured case-insensitive short codes" do
    upload(csv.sub(raw, "Test-AbC123"))
    claim("test-abc123")
    expect(response).to have_http_status(:ok)
    claim("TEST-ABC123")
    expect(response).to have_http_status(:conflict)
  end

  it "finds previous hashes, prevents reassignment and rekeys in place without resetting claims" do
    stub_env("REWARD_QR_HMAC_KEY" => "a" * 40)
    upload
    original = LegacyRewardCode.sole
    stub_env("REWARD_QR_HMAC_KEY" => "b" * 40, "REWARD_QR_HMAC_PREVIOUS_KEY" => "a" * 40)
    claim
    expect(response).to have_http_status(:ok)
    expect(RewardLedgerEntry.sole.reason).to include("demo")
    upload(csv.sub("demo", "other"))
    expect(response).to have_http_status(:unprocessable_content)
    upload(dry_run: true)
    expect(response.parsed_body).to include("new_codes" => 0, "rekeyed" => 1)
    expect(LegacyRewardCode.sole.code_hmac_hash).to eq(original.code_hmac_hash)
    upload
    stub_env("REWARD_QR_HMAC_PREVIOUS_KEY" => nil)
    expect(LegacyRewardCode.sole).to have_attributes(id: original.id, code_hmac_hash: LegacyRewardCode.digest(raw))
    claim(account: other)
    expect(response).to have_http_status(:conflict)
    expect(RewardLedgerEntry.count).to eq(1)
  end

  it "turns a ledger uniqueness conflict into 409" do
    upload
    allow(RewardLedgerEntry).to receive(:create!).and_raise(ActiveRecord::RecordNotUnique)
    claim
    expect(response).to have_http_status(:conflict)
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

  it "adds a printed claim to an imported opening balance and shows both in history" do
    RewardLedgerEntry.create!(consumer_account: member, entry_kind: "legacy_opening_balance", delta_points: 42,
                              reason: "Opening Rewards balance", import_batch_id: SecureRandom.uuid,
                              legacy_member_id: "demo-1", idempotency_key: SecureRandom.uuid)
    upload
    claim
    expect(response.parsed_body).to include("points_earned" => 35, "balance" => 77)
    expect(AdminMemberHistory.new(member).summary("demo")).to include(points_balance: 77, points_earned: 77)
    expect(MemberRewardsHistory.new(member).page.first.pluck(:title)).to contain_exactly(
      "Opening Rewards balance", "Scanned a printed Rewards code"
    )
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
    no_lock = ->(*) { raise "future code reached claim locks" }
    ActiveSupport::Notifications.subscribed(no_lock, RewardQrClaim::BEFORE_LOCK_EVENT) do
      travel_to(batch.valid_from - 1.second) { claim }
    end
    expect(response.parsed_body).to eq(missing)
    travel_to(batch.valid_until) { claim }
    expect(response).to have_http_status(:gone)
    expect(RewardLedgerEntry.count).to eq(0)
  end

  it "limits attempts across IPs per member and across members per IP" do
    freeze_time
    upload
    limit = Rack::Attack::REWARDS_THROTTLES.fetch("rewards/claims/ip").last
    limit.times { claim("bad") }
    expect(response).to have_http_status(:not_found)
    claim(ip: "203.0.113.2")
    expect(response).to have_http_status(:too_many_requests)
    expect(response.headers["Retry-After"]).to eq(Rack::Attack::REWARDS_RATE_PERIOD.to_i.to_s)
    claim(account: other)
    expect(response).to have_http_status(:too_many_requests)
    expect(RewardLedgerEntry.count).to eq(0)
  end
end
