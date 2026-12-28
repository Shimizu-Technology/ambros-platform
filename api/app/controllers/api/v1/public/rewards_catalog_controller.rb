module Api
  module V1
    module Public
      # The Current Guam Rewards shop (p2.06): active items (merch and raffles), the pickup stores
      # and the pickup windows. `categories` are the "Shop all" rows in order (slice C1-Shop):
      # "New this week", the categories staff show, in their order, then "All". A hidden
      # category's items still come in the list, and members find them under "All". Sample rows drop out in production. Raffle items always carry the
      # "Demo — Official Rules / AMOE required before live launch" notice.
      class RewardsCatalogController < ApplicationController
        def show
          items = RewardItem.publicly_visible.includes(:media, :reward_category, :also_in_reward_categories).ordered.to_a
          stores = PickupStore.bookable.ordered.to_a
          rules = StoreVisitRules.current
          publishable = RewardItem.publishable_media_ids(items.map(&:media_id))

          # Stock changes with every redemption, so keep shared caches short.
          response.headers["Cache-Control"] = "public, max-age=15"
          render json: {
            items: items.map { |item| RewardShopPayload.item(item, publishable_media_ids: publishable) },
            categories: RewardCategory.catalog_rows,
            stores: stores.map { |store| RewardShopPayload.store(store, window_minutes: rules.window_minutes) },
            pickup_windows: RewardShopPayload.pickup_windows,
            booking_horizon_days: rules.days_ahead,
            # Slice R4: the visit rules, so the app can say them (the server still checks each one).
            visit_rules: rules.as_json.except(:missed_policy).merge(hold_missed: rules.hold_missed?),
            hold_days: RewardRedemption::HOLD_AFTER_WINDOW.in_days.to_i,
            points_per_pack: SiteSetting.pick(:rewards_points_per_pack),
            raffle_notice: RewardItem::RAFFLE_DEMO_NOTICE,
            eligibility_note: RewardItem::ELIGIBILITY_NOTE
          }
        end
      end
    end
  end
end
