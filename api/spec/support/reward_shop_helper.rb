# Builders for the Rewards shop specs (p2.06). Synthetic items, stores and members only.
module RewardShopHelper
  GUAM = "Pacific/Guam".freeze

  def shop_store!(slug: "spec-shop-store", weekdays: (0..6).to_a, active: true)
    PickupStore.find_or_create_by!(slug: slug) do |store|
      store.name = slug.titleize
      store.village = "Tamuning"
      store.address = "Synthetic address"
      store.pickup_weekdays = weekdays
      store.active = active
    end
  end

  def shop_item!(slug: "spec-shop-hat", points: 50, stock: 5, kind: "merch", **overrides)
    RewardItem.create!(
      {
        slug: slug, title: slug.titleize, short_name: slug.tr("-", " "), kind: kind,
        category: kind == "raffle" ? "raffle" : "hats", points_cost: points,
        stock_qty: stock, active: true
      }.merge(overrides)
    )
  end

  # Gives a member points through the ledger (a QR claim, the only way points arrive).
  def grant_points!(account, points, brand: reward_brand)
    batch, tokens = create_qr_batch!(brand: brand, points: points, count: 3, label: "Spec grant #{SecureRandom.hex(3)}")
    RewardQrClaim.call(account: account, raw_code: tokens.first)
    batch
  end

  # The next bookable Guam date (tomorrow onward) the store is open for pickups.
  def next_pickup_date(store = nil, from: Time.current)
    today = from.in_time_zone(GUAM).to_date
    (1..14).map { |offset| today + offset }.find { |date| store.nil? || store.pickup_weekdays.include?(date.wday) }
  end

  def pickup_params(item, store, date: next_pickup_date(store), window: "am", **extra)
    { reward_item_id: item.slug, pickup_store_id: store.slug, pickup_date: date.iso8601, pickup_window: window }.merge(extra)
  end

  # Slice R4: sets the store visit rules (StoreVisitRules) on the settings row, e.g.
  # visit_rules!(missed_policy: "refund") for the older no-show and expiry refunds.
  def visit_rules!(window_minutes: nil, days_ahead: nil, same_day: nil, lead_minutes: nil, missed_policy: nil)
    changes = { rewards_visit_window_minutes: window_minutes, rewards_visit_days_ahead: days_ahead,
                rewards_visit_same_day: same_day, rewards_visit_lead_minutes: lead_minutes,
                rewards_missed_visit_policy: missed_policy }.compact
    SiteSetting.current.update_columns(changes)
  end

  def balance_of(account)
    RewardLedgerEntry.balance_for(account.id)
  end
end

RSpec.configure do |config|
  config.include RewardShopHelper
end
