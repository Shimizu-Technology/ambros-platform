require "digest"

# Keep the corrections in one place for existing records and future loads of the same bundle.
# Compare entire fields. Fingerprints keep old copy containing names out of the repository.
module AmbrosReviewContent
  BRANCH_ZONES = {
    "guam-hq" => "ChST", "saipan-marpac" => "ChST", "palau-shimbros" => "PWT", "american-samoa-sopac" => "SST"
  }.freeze
  UNCONFIRMED_EMAILS = {
    "guam-hq" => "info@ambrosguam.com", "palau-shimbros" => "info@shimbrospalau.com", "american-samoa-sopac" => "info@sopacinc.net"
  }.freeze
  LOGO_BATCH = %w[
    angels-envy arizona-beverage-company lucky-energy nutrl wente-family-vineyards arizona-hard
    black-velvet conciere grandial kona-big-wave-hibiscus michelob-ultra-seltzer natural-light
    oriental-brewery osmosis pokka ritas zolo
  ].freeze
  RECYCLED = "11M+ cans recycled across the partnership by 2016".freeze
  OLD_MERCHANDISER_SUMMARY = "6b639b1cc29c7b178bf9876084bc4ce62743f3ae73d35106b55cb6b217b48958".freeze
  OLD_SOPAC_PHONE = "4fc631631b087c7f821042be7b05ccc409f67a70d74d9dac6a47a3f5140c9e24".freeze
  OLD_HQ_DESCRIPTION = "5ff5f5689984f88f06ac9e93132ff388afa8f3c2cc8bab9263707621d39fb680".freeze
  HISTORY = {
    "1949-guam-founding" => [
      "79c6dd4ac87c6735a6c61d33e4389ca081939cac5d5eacae83f821823e2b860e",
      "Ambros was founded on August 30, 1949, in a tin shack in East Hagåtña. The first 500 cases sold out in two days."
    ],
    "1950-asan-growth" => [
      "c07ba754468c1bfac054f3e60388d8ea86908f9036fc5f42eac2e2235a65c8b6",
      "Ambros moved from its tin shack in East Hagåtña to an office and warehouse in Asan."
    ],
    "1962-typhoon-karen" => [
      "b160920b33c2c5fd8929dfc2d49bd06eabcd6a30edfa1413f0da2d1bcb41873b",
      "After Super Typhoon Karen hit Guam in 1962, the team rebuilt. By 1965, Ambros was on Ypao Road in Tamuning."
    ],
    "1984-export-wholesaler-of-the-year" => [
      "2669b4d03b0796d89743dce32f9269e96122a89a4c469160ad54ee163d82d62c",
      "The Anigua office and controlled-environment warehouse opened in 1984. That year, Anheuser-Busch named Ambros Export Wholesaler of the Year."
    ],
    "1986-family-and-divisions" => [
      "6f0f81a3cdc012054065cd7d23feb2d88b1f43946a00b5b64719280a71e40b5d",
      "Ambros organized its business into two divisions, Beverage & Tobacco/Liquor and Health & Beauty Aids."
    ],
    "1998-hall-of-fame" => [
      "345b09c4ad9a751231e1bb28fea37feed8fcb6ec6828bdafcb90a436fe9fe7e4",
      "In 1998, the Guam Chamber of Commerce inducted the founder of Ambros into the Guam Business Hall of Fame."
    ],
    "2007-irecycle-guam" => [
      "9a853b58413a44145eec4eb12fd436843b81cb3a1a656d59682f722891c97f57",
      "Ambros and six partners helped start i*recycle in 2007 to raise funds for Guam schools. By 2016, the partnership had recycled more than 11 million cans."
    ],
    "2014-harmon-hq-and-sopac" => [
      "c26d16493c35dfe1152f25bff667f6e5e66faa66eb021505f382ed39d7da9f58",
      "Ambros moved into its 60,000 sq ft headquarters in Harmon Industrial Park on Guam and launched South Pacific Distributors (SoPac) in Pago Pago, American Samoa."
    ]
  }.freeze

  module_function

  def correct(record)
    case record
    when SiteSetting
      defaults = SiteSetting::DEFAULT_ATTRIBUTES
      if record.hero_eyebrow == "Ambros Inc. · Family-owned since 1949"
        record.hero_eyebrow = defaults[:hero_eyebrow]
      end
      if record.hero_subheadline == "Beverages, household goods and industrial supplies for Guam and the islands, from one family since 1949."
        record.hero_subheadline = defaults[:hero_subheadline]
      end
    when Branch
      correct_branch(record)
    when Brand
      # The batch used one expiry for all the new logos. Keep dates set separately by staff.
      record.new_until = nil if LOGO_BATCH.include?(record.slug) && record.new_until == Date.new(2027, 3, 9)
    when HistoryMilestone
      fingerprint, body = HISTORY[record.era_slug]
      record.body = body if fingerprint && Digest::SHA256.hexdigest(record.body.to_s) == fingerprint
    when CommunityInitiative
      case [ record.slug, record.metric_highlight ]
      when [ "irecycle-guam", "11M+ Cans Recycled" ]
        record.metric_highlight = RECYCLED
      when [ "veteran-island-community-support", "75+ Years of Island Giving" ]
        record.metric_highlight = nil
      end
    when JobPosting
      if record.slug == "merchandiser-guam-hq" && Digest::SHA256.hexdigest(record.summary.to_s) == OLD_MERCHANDISER_SUMMARY
        record.summary = "You need a valid driver’s license and must be able to lift 50 lb. Build displays and restock grocery and convenience stores across Guam."
      end
    end
  end

  def correct_branch(branch)
    zone = BRANCH_ZONES[branch.slug]
    return unless zone

    branch.contact_email = nil if branch.contact_email == UNCONFIRMED_EMAILS[branch.slug]
    if branch.slug == "american-samoa-sopac" && Digest::SHA256.hexdigest(branch.phone.to_s) == OLD_SOPAC_PHONE
      branch.phone = "+1 (684) 699-0472"
    end
    if branch.slug == "guam-hq" && Digest::SHA256.hexdigest(branch.description.to_s) == OLD_HQ_DESCRIPTION
      branch.description = "Ambros was founded on Guam in 1949. The Harmon headquarters serves Guam and export customers in the FSM and the Marshall Islands."
    end
    branch.hours_json = {} if branch.hours_json == old_hours(zone, guam: branch.slug == "guam-hq")
  end

  def old_hours(zone, guam:)
    closed = { "days" => "Sat – Sun", "hours" => "Closed" }
    warehouse = if guam
      [
        { "days" => "Mon – Fri", "hours" => "7:30 AM – 4:30 PM ChST" },
        { "days" => "Saturday", "hours" => "8:00 AM – 12:00 PM ChST (Will-Call)" },
        { "days" => "Sunday", "hours" => "Closed" }
      ]
    else
      [ { "days" => "Mon – Fri", "hours" => "8:00 AM – 4:30 PM #{zone}" }, closed ]
    end
    {
      "office" => [ { "days" => "Mon – Fri", "hours" => "8:00 AM – 5:00 PM #{zone}" }, closed ],
      "warehouse" => warehouse
    }
  end
end
