# p2.06 Rewards shop: the 18-item merch and raffle catalog, as sample data (is_sample, so
# production never shows it). Item names follow the Current Guam demo; photos live in the media
# bucket under the Current Guam prefix, never in this repo. Drawing dates count from when it runs.
# Made once by slug through the model, like admin does; an admin's later edits (stock, price) are
# never overwritten. db/seeds.rb and preview:demo_refresh both call it, so the shop comes back after
# sample_data:clear.
class SampleRewardCatalog
  ITEMS = [
    { slug: "raffle-canopy", title: "Budweiser 10′ × 10′ Canopy", short_name: "canopy", kind: "raffle", category: "raffle",
      points_cost: 20, stock_qty: 1, draw_in_days: 10, on_ladder: true, image_path: "merch/raffle-canopy.webp", image_alt: "Red Budweiser pop-up canopy" },
    { slug: "raffle-cooler", title: "Budweiser CSR Rolling Cooler Cart", short_name: "cooler cart", kind: "raffle", category: "raffle",
      points_cost: 20, stock_qty: 1, draw_in_days: 22, image_path: "merch/raffle-cooler.webp", image_alt: "Red rolling cooler cart" },
    { slug: "raffle-speaker", title: "Bud Light Super Bowl LXI Speaker", short_name: "speaker", kind: "raffle", category: "raffle",
      points_cost: 20, stock_qty: 1, draw_in_days: 52, image_path: "merch/raffle-speaker.webp", image_alt: "Blue Bud Light speaker" },
    { slug: "fokai-towel", title: "Budweiser × Fōkai Mini Towel", short_name: "Fōkai towel", category: "outdoor",
      points_cost: 40, stock_qty: 40, on_ladder: true, image_path: "merch/fokai-towel.jpg", image_alt: "Red camo Fōkai towel on the sand", image_framed: true },
    { slug: "bl-trucker", title: "Bud Light Trucker Hat", short_name: "trucker hat", category: "hats",
      points_cost: 80, stock_qty: 30, on_ladder: true, image_path: "merch/bl-trucker.webp", image_alt: "Blue and white Bud Light trucker hat" },
    { slug: "fokai-umbrella", title: "Budweiser × Fōkai Umbrella", short_name: "Fōkai umbrella", category: "outdoor",
      points_cost: 100, stock_qty: 42, per_member_limit: 1, image_path: "merch/fokai-umbrella.jpg", image_alt: "Red camo Fōkai beach umbrella", image_framed: true },
    { slug: "bud-stein", title: "Budweiser 150th Holiday Stein", short_name: "holiday stein", category: "holiday",
      points_cost: 120, stock_qty: 20, is_new: true, on_ladder: true, image_path: "merch/bud-stein.webp", image_alt: "Budweiser holiday stein" },
    { slug: "bud-winter-hat", title: "Budweiser Winter 2026 Hat", short_name: "winter hat", category: "hats",
      points_cost: 130, stock_qty: 20, is_new: true, image_path: "merch/bud-winter-hat.webp", image_alt: "Budweiser knit winter hat" },
    { slug: "bl-summer-tee", title: "Bud Light Easy To Drink T-Shirt", short_name: "Bud Light tee", category: "shirts",
      points_cost: 130, stock_qty: 25, sizes: %w[S M L XL 2XL], image_path: "merch/bl-summer-tee.webp", image_alt: "Bud Light T-shirt" },
    { slug: "bl-nfl-hat", title: "Bud Light × NFL Snapback Hat", short_name: "NFL snapback", category: "hats",
      points_cost: 130, stock_qty: 15, image_path: "merch/bl-nfl-hat.webp", image_alt: "Bud Light NFL snapback hat" },
    { slug: "bud-holiday-tee", title: "Budweiser Holiday Can T-Shirt", short_name: "holiday tee", category: "shirts", also_in: %w[holiday],
      points_cost: 140, stock_qty: 25, is_new: true, sizes: %w[S M L XL 2XL], image_path: "merch/bud-holiday-tee.webp", image_alt: "Budweiser holiday can T-shirt" },
    { slug: "bl-nfl-tee", title: "Bud Light × NFL T-Shirt", short_name: "NFL tee", category: "shirts",
      points_cost: 140, stock_qty: 25, sizes: %w[S M L XL 2XL], image_path: "merch/bl-nfl-tee.webp", image_alt: "Bud Light NFL T-shirt" },
    { slug: "bud-corduroy-hat", title: "Budweiser 150th Corduroy Hat", short_name: "corduroy hat", category: "hats",
      points_cost: 160, stock_qty: 15, on_ladder: true, image_path: "merch/bud-corduroy-hat.webp", image_alt: "Cream Budweiser corduroy hat" },
    { slug: "mich-golf-tee", title: "Michelob Ultra Golf Club T-Shirt", short_name: "golf tee", category: "shirts",
      points_cost: 165, stock_qty: 20, sizes: %w[S M L XL 2XL], image_path: "merch/mich-golf-tee.webp", image_alt: "Michelob Ultra golf T-shirt" },
    { slug: "bad-day-hat", title: "Bad Day To Be A Budweiser Hat", short_name: "Bad Day hat", category: "hats",
      points_cost: 175, stock_qty: 10, image_path: "merch/bad-day-hat.webp", image_alt: "Budweiser cap" },
    { slug: "mich-umbrella", title: "Michelob Ultra 62″ MVP Umbrella", short_name: "MVP umbrella", category: "outdoor",
      points_cost: 185, stock_qty: 12, is_new: true, image_path: "merch/mich-umbrella.webp", image_alt: "Michelob Ultra golf umbrella" },
    # Out of stock on purpose, so the preview shows the sold-out state.
    { slug: "bud-henley", title: "Budweiser Baseball Henley", short_name: "henley", category: "shirts",
      points_cost: 220, stock_qty: 0, sizes: %w[S M L XL 2XL], image_path: "merch/bud-henley.webp", image_alt: "Budweiser baseball henley" },
    { slug: "king-grill-tee", title: "Budweiser King Of The Grill T-Shirt", short_name: "grill tee", category: "shirts",
      points_cost: 240, stock_qty: 20, sizes: %w[S M L XL 2XL], image_path: "merch/king-grill-tee.webp", image_alt: "Budweiser King of the Grill T-shirt" }
  ].freeze

  # The items it made this time.
  def self.ensure!(now: Time.current)
    ITEMS.each_with_index.filter_map do |attrs, index|
      next if RewardItem.exists?(slug: attrs[:slug])

      RewardItem.create!(
        slug: attrs[:slug], title: attrs[:title], short_name: attrs[:short_name], kind: attrs.fetch(:kind, "merch"),
        category: attrs[:category], also_in_categories: attrs.fetch(:also_in, []), points_cost: attrs[:points_cost],
        stock_qty: attrs[:stock_qty], per_member_limit: attrs[:per_member_limit], sizes_json: attrs.fetch(:sizes, []),
        draw_at: attrs[:draw_in_days] && (now + attrs[:draw_in_days].days).in_time_zone("Pacific/Guam").change(hour: 19),
        is_new: attrs.fetch(:is_new, false), on_ladder: attrs.fetch(:on_ladder, false), image_path: attrs[:image_path],
        image_alt: attrs[:image_alt], image_framed: attrs.fetch(:image_framed, false), position: (index + 1) * 10,
        active: true, is_sample: true
      )
    end
  end
end
