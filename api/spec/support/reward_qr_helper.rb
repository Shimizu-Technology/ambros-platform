module RewardQrHelper
  def reward_category(slug)
    BrandCategory.find_or_create_by!(slug: slug) do |category|
      category.name = slug.titleize
      category.regulated_category = BrandCategory::REGULATED_SLUGS.include?(slug)
    end
  end

  def reward_brand(slug: "spec-lager", category_slug: "beer", name: nil)
    Brand.find_or_create_by!(slug: slug) do |brand|
      brand.name = name || slug.titleize
      brand.brand_category = reward_category(category_slug)
      brand.is_tobacco_corporate_only = category_slug == "tobacco"
    end
  end

  # A batch and its raw tokens, without the PDF (RewardQrBatchCreator is covered on its own).
  def create_qr_batch!(brand: reward_brand, points: 25, count: 3, expires_at: 30.days.from_now, label: "Spec batch")
    batch = RewardQrBatch.create!(
      brand: brand, label: label, points_value: points, codes_count: count,
      expires_at: expires_at, pdf_generated_at: Time.current
    )
    tokens = Array.new(count) do |index|
      token = RewardQrToken.generate
      batch.reward_qr_codes.create!(serial: index + 1, code_hmac_hash: RewardQrToken.digest(token))
      token
    end
    [ batch, tokens ]
  end

  def create_active_member!(phone)
    now = Time.current
    ConsumerAccount.create!(
      phone_e164: phone, status: "active", phone_verified_at: now,
      age_verified_at: now, exclusion_attested_at: now, residency_attested_at: now
    )
  end

  def member_access_token(account)
    ConsumerTokens.issue!(account).access_token
  end

  # Spec cleanup for committed rows (concurrency specs). The ledger trigger only lets rows go with
  # the purge setting on and a development/test/preview marker, so this sets both for one
  # transaction and removes the temporary marker again.
  def purge_committed_reward_rows!
    ActiveRecord::Base.transaction do
      created_marker = PlatformRuntimeMarker.first.nil? && PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
      RewardLedgerEntry.allow_purge_in_current_transaction!
      RewardLedgerEntry.delete_all
      RewardQrCode.delete_all
      RewardQrBatch.delete_all
      created_marker.destroy! if created_marker
    end
  end
end

RSpec.configure do |config|
  config.include RewardQrHelper
end
