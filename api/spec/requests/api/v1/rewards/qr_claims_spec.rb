require "rails_helper"

RSpec.describe "Rewards QR claims (POST /api/v1/rewards/claims)", type: :request do
  let(:member) { create_active_member!(demo_phone(1)) }
  let(:other_member) { create_active_member!(demo_phone(2)) }
  let(:token) { member_access_token(member) }
  let(:other_token) { member_access_token(other_member) }
  let!(:batch_and_tokens) { create_qr_batch!(points: 25, count: 3) }
  let(:batch) { batch_and_tokens.first }
  let(:codes) { batch_and_tokens.last }

  def claim(code, access_token = token, path: "/api/v1/rewards/claims")
    post path, params: { code: code }.to_json, headers: json_headers(bearer(access_token))
  end

  it "still finds native cards while the prior printing key is configured" do
    stub_env("REWARD_QR_HMAC_PREVIOUS_KEY" => RewardQrToken.key, "REWARD_QR_HMAC_KEY" => "b" * 40)
    claim(codes[0])
    expect(response).to have_http_status(:ok)
  end

  it "earns once: 200 with points_earned and the new balance, and one ledger entry" do
    claim(codes[0])

    expect(response).to have_http_status(:ok)
    expect(response.headers["Cache-Control"]).to eq("no-store")
    body = response.parsed_body
    expect(body).to include("status" => "claimed", "replayed" => false, "points_earned" => 25, "balance" => 25)
    expect(body["brand"]).to eq("name" => batch.brand.name, "slug" => batch.brand.slug)
    expect(body.to_json).not_to include(codes[0])

    entry = RewardLedgerEntry.sole
    expect(entry).to have_attributes(consumer_account_id: member.id, entry_kind: "qr_claim", delta_points: 25,
                                     idempotency_key: "qr_claim:#{entry.reward_qr_code_id}")
    expect(RewardQrCode.find(entry.reward_qr_code_id)).to have_attributes(claimed_by_consumer_id: member.id)
  end

  it "adds up across cards and shows the balance on /rewards/me" do
    claim(codes[0])
    claim(codes[1])
    expect(response.parsed_body).to include("points_earned" => 25, "balance" => 50)

    get "/api/v1/rewards/me", headers: bearer(token)
    expect(response.parsed_body["points_balance"]).to eq(50)
  end

  it "accepts the typed form: lowercase, hyphen groups, spaces and O/I/L look-alikes" do
    typed = RewardQrToken.display(codes[0]).downcase.tr("0", "o").gsub("-", " - ")
    claim(typed)
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body["points_earned"]).to eq(25)
  end

  it "replays a same-account retry as an idempotent 200 with no new points" do
    claim(codes[0])
    first = response.parsed_body

    claim(codes[0])
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body).to include("replayed" => true, "points_earned" => 25, "balance" => 25,
                                            "claimed_at" => first["claimed_at"])
    expect(RewardLedgerEntry.count).to eq(1)
  end

  it "refuses a second account with 409 Already claimed and writes nothing" do
    claim(codes[0])
    claim(codes[0], other_token)

    expect(response).to have_http_status(:conflict)
    expect(response.parsed_body).to eq("error" => "already_claimed", "code" => "already_claimed", "message" => "Already claimed")
    expect(RewardLedgerEntry.where(consumer_account_id: other_member.id)).to be_empty
    expect(RewardLedgerEntry.count).to eq(1)
  end

  it "404s an unknown, malformed, blank or non-string code" do
    [ RewardQrToken.generate, "not-a-code", "", nil, { "x" => "y" }, [ codes[0] ], "#{codes[0]}0" ].each do |bad|
      claim(bad)
      expect(response).to have_http_status(:not_found), "expected 404 for #{bad.inspect}"
      expect(response.parsed_body["error"]).to eq("not_found")
    end
    expect(RewardLedgerEntry.count).to eq(0)
  end

  it "404s (not 500) when the code row is deleted between the lookup and the lock" do
    stale = RewardQrCode.find_by_token(codes[2])
    allow(RewardQrCode).to receive(:find_by_token).and_return(stale)
    RewardQrCode.where(id: stale.id).delete_all

    claim(codes[2])
    expect(response).to have_http_status(:not_found)
    expect(response.parsed_body["code"]).to eq("qr_code_not_found")
    expect(RewardLedgerEntry.count).to eq(0)
  end

  it "410s an expired code (checked at claim time in the lock)" do
    travel_to(batch.expires_at + 1.second) { claim(codes[0], member_access_token(member)) }
    expect(response).to have_http_status(:gone)
    expect(response.parsed_body["code"]).to eq("qr_code_expired")
    expect(RewardLedgerEntry.count).to eq(0)
  end

  it "410s a voided batch and a voided single code" do
    batch.update!(voided_at: Time.current)
    claim(codes[0])
    expect(response).to have_http_status(:gone)
    expect(response.parsed_body["code"]).to eq("qr_code_void")

    _other_batch, other_codes = create_qr_batch!(brand: reward_brand(slug: "spec-pilsner"))
    RewardQrCode.find_by_token(other_codes[0]).update!(voided_at: Time.current)
    claim(other_codes[0])
    expect(response).to have_http_status(:gone)
    expect(response.parsed_body["code"]).to eq("qr_code_void")
    expect(RewardLedgerEntry.count).to eq(0)
  end

  it "still answers a member's own retry with 200 after the code was voided or expired" do
    claim(codes[0])
    batch.update!(voided_at: Time.current)
    claim(codes[0])
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body["replayed"]).to be(true)
  end

  it "requires a consumer session (401) and refuses a staff Clerk token" do
    post "/api/v1/rewards/claims", params: { code: codes[0] }.to_json, headers: json_headers
    expect(response).to have_http_status(:unauthorized)

    configure_test_clerk_jwks!
    claim(codes[0], build_staff_jwt(sub: "user_any_staff", mfa: true))
    expect(response).to have_http_status(:unauthorized)
    expect(RewardLedgerEntry.count).to eq(0)
  end

  it "never writes the code to the log" do
    log = capture_rails_log { claim(codes[0]) }
    expect(response).to have_http_status(:ok)
    expect(log).to include("[FILTERED]")
    expect(log).not_to include(codes[0])
  end

  it "keeps the ledger when the member closes the account, with PII anonymized" do
    claim(codes[0])
    delete "/api/v1/rewards/me", headers: bearer(token)
    expect(response).to have_http_status(:ok)

    member.reload
    expect(member).to have_attributes(status: "closed", phone_e164: nil, email: nil)
    expect(RewardLedgerEntry.where(consumer_account_id: member.id).sum(:delta_points)).to eq(25)
    expect(RewardQrCode.find_by_token(codes[0]).claimed_by_consumer_id).to eq(member.id)

    # The closed account's session is gone, and the claimed card stays claimed for everyone else.
    claim(codes[0], other_token)
    expect(response).to have_http_status(:conflict)
  end

  describe "routing and throttles" do
    around do |example|
      previous_store = Rack::Attack.cache.store
      Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
      # Rack::Attack keys counters by fixed wall-clock windows. Keep each burst
      # together even when the real clock crosses a ten-minute boundary.
      freeze_time { example.run }
    ensure
      Rack::Attack.cache.store = previous_store
    end

    let(:limit) { Rack::Attack::REWARDS_THROTTLES.fetch("rewards/claims/ip").last }

    it "parses its limit at boot (default 20 per 10 minutes)" do
      expect(limit).to eq(20)
      expect(Rack::Attack.throttles.fetch("rewards/claims/ip").limit).to eq(20)
    end

    it "429s after the limit, including .json and a trailing slash, and writes nothing more" do
      limit.times { claim("not-a-code") }
      expect(response).to have_http_status(:not_found)

      # A different member has a fresh personal budget, so only the IP throttle can refuse these.
      claim(codes[0], other_token, path: "/api/v1/rewards/claims.json")
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["error"]).to eq("rate_limited")
      claim(codes[0], other_token, path: "/api/v1/rewards/claims/")
      expect(response).to have_http_status(:too_many_requests)
      claim(codes[0], other_token)
      expect(response).to have_http_status(:too_many_requests)
      expect(RewardLedgerEntry.count).to eq(0)
    end

    it "404s every suffixed claims path at the router and counts it against the limit" do
      suffixes = [ ".json", ".xml", ".foo_bar", ".foo-bar", ".%6a%73%6f%6e" ]
      suffixes.each do |suffix|
        claim(codes[0], path: "/api/v1/rewards/claims#{suffix}")
        expect(response).to have_http_status(:not_found), "expected 404 for claims#{suffix}, got #{response.status}"
      end
      expect(RewardLedgerEntry.count).to eq(0)

      (limit - suffixes.size).times { claim("not-a-code") }
      claim(codes[0], other_token)
      expect(response).to have_http_status(:too_many_requests)
    end

    it "counts double-slash paths (which still reach the controller) against the same limit" do
      variants = [ "/api/v1/rewards//claims", "//api/v1/rewards/claims", "/api//v1//rewards/claims/" ]
      variants.each do |path|
        status, body = raw_rack_post(path, { code: "not-a-code" }, "HTTP_AUTHORIZATION" => "Bearer #{token}")
        expect(status).to eq(404)
        expect(body["code"]).to eq("qr_code_not_found"), "#{path} should reach the claim action"
      end

      (limit - variants.size).times { raw_rack_post("/api/v1/rewards/claims", { code: "not-a-code" }, "HTTP_AUTHORIZATION" => "Bearer #{token}") }
      variants.each do |path|
        status, body = raw_rack_post(path, { code: codes[0] }, "HTTP_AUTHORIZATION" => "Bearer #{other_token}")
        expect(status).to eq(429), "#{path} got #{status}"
        expect(body["error"]).to eq("rate_limited")
      end
      expect(RewardLedgerEntry.count).to eq(0)
    end
  end
end
