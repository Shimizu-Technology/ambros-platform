require "rails_helper"

RSpec.describe "Admin Rewards QR batches", type: :request do
  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:store) do
    PickupStore.find_or_create_by!(slug: "guam-tamuning-central") do |s|
      s.name = "Tamuning Pickup Point"
      s.village = "Tamuning"
    end
  end

  def staff(role, tag: "all", **scope)
    handle = "#{role.tr('_', '-')}-#{tag}"
    user = StaffUser.create!(clerk_user_id: "user_qr_#{handle}", email: "#{handle}-qr@example.test",
                             full_name: "Synthetic #{role.titleize}")
    user.staff_role_assignments.create!(role: role, **scope)
    user
  end

  let(:brand) { reward_brand(slug: "spec-lager", name: "Spec Lager") }
  let(:tobacco_brand) { reward_brand(slug: "spec-tobacco-co", category_slug: "tobacco", name: "Spec Tobacco Co") }
  let(:expires_on) { (Time.current.in_time_zone("Pacific/Guam").to_date + 30).iso8601 }
  let(:valid_params) do
    { reward_qr_batch: { brand_id: brand.id, label: "Spec 12-pack demo", points_value: 15, codes_count: 3, expires_on: expires_on } }
  end

  before { configure_test_clerk_jwks! }

  def as(user)
    auth_headers(build_staff_jwt(sub: user.clerk_user_id, mfa: true)).merge("Content-Type" => "application/json")
  end

  def create_batch(user, params = valid_params)
    post "/api/v1/admin/reward_qr_batches", params: params.to_json, headers: as(user)
  end

  def tokens_in(pdf)
    pdf.scan(/\(([0-9A-Z]{4}(?:-[0-9A-Z]{4}){6})\)/).flatten.map { |display| RewardQrToken.normalize(display) }
  end

  describe "role matrix" do
    it "lets super_admin and marketing create batches" do
      [ staff("super_admin"), staff("marketing") ].each do |user|
        create_batch(user)
        expect(response).to have_http_status(:created), "#{user.primary_role}: #{response.body}"
      end
      expect(RewardQrBatch.count).to eq(2)
    end

    it "403s every other role on create, index and void, and creates nothing" do
      _batch, = create_qr_batch!(brand: brand)
      users = [
        staff("hr_manager"),
        staff("hr_manager", tag: "branch", branch: guam),
        staff("branch_manager", branch: guam),
        staff("rewards_ops"),
        staff("rewards_ops", tag: "store", pickup_store: store)
      ]
      users.each do |user|
        create_batch(user)
        expect(response).to have_http_status(:forbidden), "#{user.primary_role} create got #{response.status}"
        expect(response.parsed_body["code"]).to eq("insufficient_role")

        get "/api/v1/admin/reward_qr_batches", headers: as(user)
        expect(response).to have_http_status(:forbidden)

        post "/api/v1/admin/reward_qr_batches/#{RewardQrBatch.first.id}/void", headers: as(user)
        expect(response).to have_http_status(:forbidden)
      end
      expect(RewardQrBatch.count).to eq(1)
      expect(RewardQrBatch.first.voided_at).to be_nil
    end

    it "refuses unauthenticated requests and consumer tokens (401)" do
      post "/api/v1/admin/reward_qr_batches", params: valid_params.to_json, headers: { "Content-Type" => "application/json" }
      expect(response).to have_http_status(:unauthorized)

      consumer = create_active_member!(demo_phone(1))
      post "/api/v1/admin/reward_qr_batches", params: valid_params.to_json,
                                              headers: bearer(member_access_token(consumer)).merge("Content-Type" => "application/json")
      expect(response).to have_http_status(:unauthorized)
      expect(RewardQrBatch.count).to eq(0)
    end
  end

  describe "create" do
    let(:marketing) { staff("marketing") }

    it "returns the card PDF once, stores only HMAC digests, and audit-logs the batch" do
      create_batch(marketing)

      expect(response).to have_http_status(:created)
      expect(response.headers["Cache-Control"]).to eq("no-store")
      body = response.parsed_body
      batch = RewardQrBatch.find(body.dig("reward_qr_batch", "id"))
      expect(body["reward_qr_batch"]).to include("points_value" => 15, "codes_count" => 3, "claimed_count" => 0,
                                                 "status" => "active", "expires_on" => expires_on)
      expect(batch.expires_at).to be_within(1.second).of(Date.iso8601(expires_on).in_time_zone("Pacific/Guam").end_of_day)

      pdf = Base64.strict_decode64(body.dig("pdf", "base64"))
      expect(body["pdf"]).to include("content_type" => "application/pdf")
      expect(pdf).to start_with("%PDF-1.4")
      expect(pdf).to include("+15 points", "Spec Lager", "Card 3 of 3")

      tokens = tokens_in(pdf)
      expect(tokens.size).to eq(3)
      expect(tokens.uniq.size).to eq(3)

      digests = batch.reward_qr_codes.pluck(:code_hmac_hash)
      expect(digests).to match_array(tokens.map { |t| RewardQrToken.digest(t) })
      # No column of any QR row holds a raw token.
      dump = ActiveRecord::Base.connection.select_values(
        "SELECT row_to_json(c)::text FROM reward_qr_codes c UNION ALL SELECT row_to_json(b)::text FROM reward_qr_batches b"
      ).join
      tokens.each { |t| expect(dump).not_to include(t) }

      audit = AuditLog.find_by!(action: "reward_qr_batch.created", target_id: batch.id.to_s)
      expect(audit.actor_staff_user_id).to eq(marketing.id)
      expect(audit.metadata_json).to include("brand_slug" => "spec-lager", "codes_count" => 3, "points_value" => 15)
      expect(audit.metadata_json.to_json).not_to include(tokens.first)

      # Nothing later returns the codes again.
      get "/api/v1/admin/reward_qr_batches", headers: as(marketing)
      tokens.each { |t| expect(response.body).not_to include(t) }
      expect(response.body).not_to include("code_hmac_hash")
    end

    it "prints the /s/ short link on this API's host (or REWARD_QR_SHORT_LINK_BASE_URL)" do
      stub_env("REWARD_QR_SHORT_LINK_BASE_URL" => "https://rewards-api.example.test")
      allow(RewardQrCardPdfBuilder).to receive(:build).and_call_original
      create_batch(marketing)
      expect(RewardQrCardPdfBuilder).to have_received(:build) do |cards:, **|
        expect(cards.map(&:url)).to all(match(%r{\Ahttps://rewards-api\.example\.test/s/[0-9A-Z]{28}\z}))
      end
    end

    it "keeps the tokens out of the log" do
      log = capture_rails_log { create_batch(marketing) }
      tokens = tokens_in(Base64.strict_decode64(response.parsed_body.dig("pdf", "base64")))
      tokens.each { |t| expect(log).not_to include(t) }
    end

    it "422s a tobacco brand and writes nothing (no batch, codes or audit)" do
      create_batch(marketing, valid_params.deep_merge(reward_qr_batch: { brand_id: tobacco_brand.id }))
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "brand_id").join).to include("tobacco")
      expect(RewardQrBatch.count + RewardQrCode.count).to eq(0)
      expect(AuditLog.where(action: "reward_qr_batch.created")).to be_empty
    end

    it "422s bad counts, points, expiry and brand" do
      [
        { codes_count: 2 }, { codes_count: 6 }, { points_value: 0 }, { points_value: 1001 },
        { expires_on: "2020-01-01" }, { expires_on: "next week" }, { brand_id: 0 }, { label: " " }
      ].each do |override|
        create_batch(marketing, valid_params.deep_merge(reward_qr_batch: override))
        expect(response).to have_http_status(:unprocessable_content), "#{override} got #{response.status}"
      end
      expect(RewardQrBatch.count).to eq(0)
    end

    it "saves nothing if the PDF can't be built" do
      allow(RewardQrCardPdfBuilder).to receive(:build).and_raise(StandardError, "boom")
      begin
        create_batch(marketing)
      rescue StandardError => e
        expect(e.message).to eq("boom")
      end
      expect(RewardQrBatch.count + RewardQrCode.count).to eq(0)
    end
  end

  describe "index and void" do
    let(:super_admin) { staff("super_admin") }

    it "lists batches with claimed counts and only non-tobacco eligible brands" do
      tobacco_brand
      batch, tokens = create_qr_batch!(brand: brand)
      RewardQrClaim.call(account: create_active_member!(demo_phone(1)), raw_code: tokens[0])

      get "/api/v1/admin/reward_qr_batches", headers: as(super_admin)
      expect(response).to have_http_status(:ok)
      row = response.parsed_body["reward_qr_batches"].sole
      expect(row).to include("id" => batch.id, "claimed_count" => 1, "codes_count" => 3, "status" => "active")
      eligible = response.parsed_body["eligible_brands"].map { |b| b["slug"] }
      expect(eligible).to include("spec-lager")
      expect(eligible).not_to include("spec-tobacco-co")
      expect(Brand.where(slug: eligible).joins(:brand_category).where(brand_categories: { slug: "tobacco" })).to be_empty
    end

    it "voids a batch once (audited), after which its cards answer 410" do
      batch, tokens = create_qr_batch!(brand: brand)
      2.times do
        post "/api/v1/admin/reward_qr_batches/#{batch.id}/void", headers: as(super_admin)
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body.dig("reward_qr_batch", "status")).to eq("void")
      end
      expect(AuditLog.where(action: "reward_qr_batch.voided", target_id: batch.id.to_s).count).to eq(1)

      expect { RewardQrClaim.call(account: create_active_member!(demo_phone(2)), raw_code: tokens[1]) }
        .to raise_error(RewardClaimError) { |e| expect(e.status).to eq(:gone) }
    end
  end

  describe "brands referenced by a batch" do
    let(:super_admin) { staff("super_admin") }

    it "422s moving the brand into tobacco and refuses deleting it" do
      create_qr_batch!(brand: brand)
      patch "/api/v1/admin/brands/#{brand.id}", params: { brand: { brand_category_id: reward_category("tobacco").id } }.to_json,
                                                headers: as(super_admin)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("tobacco")
      expect(brand.reload.brand_category.slug).to eq("beer")

      delete "/api/v1/admin/brands/#{brand.id}", headers: as(super_admin)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("brand_in_use")
      expect(Brand.exists?(brand.id)).to be(true)
    end

    it "maps a batch that appears after the restrict check (the FK refuses the DELETE) to the same 422" do
      batch, = create_qr_batch!(brand: brand)
      # Skip the restrict_with_error check, as if the batch committed between that check and the
      # DELETE: the raw DELETE hits the database foreign key, which raises InvalidForeignKey.
      allow_any_instance_of(Brand).to receive(:destroy!) { |b| Brand.where(id: b.id).delete_all }

      delete "/api/v1/admin/brands/#{brand.id}", headers: as(super_admin)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("brand_in_use")
      expect(Brand.exists?(brand.id)).to be(true)
      expect(RewardQrBatch.exists?(batch.id)).to be(true)
      expect(AuditLog.where(action: "brand.deleted", target_id: brand.id.to_s)).to be_empty
    end

    it "keeps an unrelated foreign-key failure distinct (not brand_in_use)" do
      allow_any_instance_of(Brand).to receive(:destroy!)
        .and_raise(ActiveRecord::InvalidForeignKey, 'violates foreign key constraint "fk_other" on table "some_other_table"')

      expect { delete "/api/v1/admin/brands/#{brand.id}", headers: as(super_admin) }
        .to raise_error(ActiveRecord::InvalidForeignKey, /some_other_table/)
    end

    it "still deletes a brand that has no batch" do
      other = reward_brand(slug: "spec-unbatched")
      delete "/api/v1/admin/brands/#{other.id}", headers: as(super_admin)
      expect(response).to have_http_status(:ok)
      expect(Brand.exists?(other.id)).to be(false)
    end
  end
end
