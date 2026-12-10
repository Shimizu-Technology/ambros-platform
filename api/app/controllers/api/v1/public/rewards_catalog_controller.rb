module Api
  module V1
    module Public
      # The Current Guam Rewards shop (p2.06): active items (merch and raffles), the pickup stores
      # and the pickup windows. Sample rows drop out in production. Raffle items always carry the
      # "Demo — Official Rules / AMOE required before live launch" notice.
      class RewardsCatalogController < ApplicationController
        def show
          items = RewardItem.publicly_visible.includes(:media).ordered.to_a
          stores = PickupStore.bookable.ordered.to_a
          publishable = RewardItem.publishable_media_ids(items.map(&:media_id))

          # Stock changes with every redemption, so keep shared caches short.
          response.headers["Cache-Control"] = "public, max-age=15"
          render json: {
            items: items.map { |item| RewardShopPayload.item(item, publishable_media_ids: publishable) },
            categories: RewardItem::SHOP_CATEGORIES,
            stores: stores.map { |store| RewardShopPayload.store(store) },
            pickup_windows: RewardShopPayload.pickup_windows,
            booking_horizon_days: RewardRedemption::BOOKING_HORIZON_DAYS,
            hold_days: RewardRedemption::HOLD_AFTER_WINDOW.in_days.to_i,
            raffle_notice: RewardItem::RAFFLE_DEMO_NOTICE,
            eligibility_note: RewardItem::ELIGIBILITY_NOTE
          }
        end
      end
    end
  end
end
