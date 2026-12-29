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
  OLD_MERCHANDISER_QUALIFICATIONS = "c47c3664235ec553fbb703d9e45a45082880089e82e068407f7dea9a35654d9c".freeze
  OLD_VETERAN_BODY = "ea88f9aefd3b9988724058c23db5c5513614ee075497ac1b21a132e2ea4d1267".freeze
  OLD_PAPER_DESCRIPTION = "f3670ef805c7bbeff46aa611ad4d88c52e6ecd536468553526c424567ecdb69f".freeze
  OLD_SOPAC_PHONE = "4fc631631b087c7f821042be7b05ccc409f67a70d74d9dac6a47a3f5140c9e24".freeze
  OLD_WORK_LABEL = "Are you legally authorized to work in this territory?".freeze
  WORK_LABEL = "Are you legally authorized to work in this location?".freeze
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

  # Return a status per field so the operator can distinguish a staff edit from a prior run.
  def correct(record)
    apply_changes(record, changes_for(record))
  end

  def apply_changes(record, changes)
    changes.to_h do |field, (expected, replacement)|
      value = record[field]
      status = if value == replacement
        "already-corrected"
      elsif expected === value
        record[field] = replacement
        "matched"
      else
        "mismatch"
      end
      [ field, status ]
    end
  end

  def fingerprint(digest)
    ->(value) { Digest::SHA256.hexdigest(value.to_s) == digest }
  end

  def changes_for(record)
    case record
    when SiteSetting
      defaults = SiteSetting::DEFAULT_ATTRIBUTES
      return {
        hero_eyebrow: [ "Ambros Inc. · Family-owned since 1949", defaults[:hero_eyebrow] ],
        hero_subheadline: [ "Beverages, household goods and industrial supplies for Guam and the islands, from one family since 1949.", defaults[:hero_subheadline] ]
      }
    when Branch
      return branch_changes(record)
    when Brand
      # The batch used one expiry for all the new logos. Keep dates set separately by staff.
      return { new_until: [ Date.new(2027, 3, 9), nil ] } if LOGO_BATCH.include?(record.slug)
    when HistoryMilestone
      digest, body = HISTORY[record.era_slug]
      return { body: [ fingerprint(digest), body ] } if digest
    when ContactDesk
      if record.slug == "guam-paper-cleaning-hygiene"
        return { description: [ fingerprint(OLD_PAPER_DESCRIPTION),
                                "Paper goods, cleaning supplies and hygiene products for stores, offices and restaurants. For infant formula or jerky, call the main line and ask the operator to connect you." ] }
      end
    when CommunityInitiative
      case record.slug
      when "irecycle-guam"
        return { metric_highlight: [ "11M+ Cans Recycled", RECYCLED ] }
      when "veteran-island-community-support"
        return {
          metric_highlight: [ "75+ Years of Island Giving", nil ],
          body: [ fingerprint(OLD_VETERAN_BODY), "The annual Ambros Fishing Tournament offers veterans a discount on boat entry." ]
        }
      end
    when ApplicationFormTemplate
      return work_label_changes(record) if record.slug == "default-standard-application"
    when JobPosting
      if record.slug == "merchandiser-guam-hq"
        return {
          summary: [ fingerprint(OLD_MERCHANDISER_SUMMARY),
                     "You need a valid driver’s license and must be able to lift 50 lb. Build displays and restock grocery and convenience stores across Guam." ],
          qualifications: [ fingerprint(OLD_MERCHANDISER_QUALIFICATIONS),
                            "You need a valid driver’s license, a high school diploma and the ability to lift 50 lb safely. Merchandising experience is a plus." ]
        }
      end
    end
    {}
  end

  # Palau is a country, so the eligibility question names a location rather than a territory.
  def work_label_changes(template)
    fields = template.fields_json
    return {} unless fields.is_a?(Array)

    question = ->(label) { fields.any? { |f| f.is_a?(Hash) && f["key"] == "work_authorized" && f["label"] == label } }
    if question.call(OLD_WORK_LABEL)
      fixed = fields.map do |f|
        f.is_a?(Hash) && f["key"] == "work_authorized" && f["label"] == OLD_WORK_LABEL ? f.merge("label" => WORK_LABEL) : f
      end
      { fields_json: [ fields, fixed ] }
    elsif question.call(WORK_LABEL)
      { fields_json: [ fields, fields ] }
    else
      { fields_json: [ ->(_) { false }, nil ] }
    end
  end

  def branch_changes(branch)
    zone = BRANCH_ZONES[branch.slug]
    return {} unless zone

    changes = {}
    email = UNCONFIRMED_EMAILS[branch.slug]
    changes[:contact_email] = [ email, nil ] if email
    changes[:hours_json] = [ old_hours(zone, guam: branch.slug == "guam-hq"), {} ]
    case branch.slug
    when "american-samoa-sopac"
      changes[:phone] = [ fingerprint(OLD_SOPAC_PHONE), "+1 (684) 699-0472" ]
    when "guam-hq"
      changes[:description] = [ fingerprint(OLD_HQ_DESCRIPTION),
                                "Ambros was founded on Guam in 1949. The Harmon headquarters serves Guam and export customers in the FSM and the Marshall Islands." ]
    end
    changes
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
