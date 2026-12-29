require "digest"

# Shared by the preview repair and the CMS loader. Compare whole fields so subsequent
# editorial changes survive a repair. Never infer a supplier from the category.
module AmbrosReviewFacts
  SUPPLIERS = {
    "conciere" => [ "Heaven Hill", "LeVecke Corporation" ],
    "angels-ink" => [ "Scheid Family Wines", nil ],
    "arizona-hard" => [ "AriZona / AB", nil ],
    "qure" => [ "Qure Water", nil ],
    "royal-mills" => [ "Royal Mills", nil ]
  }.freeze
  LEGACY_MAJURO = "rmi-majuro-ebeye".freeze
  MAJURO = "rmi-majuro".freeze
  MAJURO_NAMES = [ "Majuro & Ebeye (Marshall Islands)", "Majuro (Marshall Islands)" ].freeze
  MARKET_DESCRIPTIONS = {
    "fsm-yap" => "Scheduled Western Carolines sea-freight distribution from Guam HQ.",
    "fsm-pohnpei" => "Containerized beverage and consumer goods export managed by Guam HQ.",
    "fsm-chuuk" => "Export shipping and wholesale fulfillment from Guam HQ since 1982.",
    MAJURO => "Long-standing Marshall Islands export lane operating since 1983."
  }.freeze
  MARKETING_JOB = "marketing-technician-guam-hq".freeze
  OLD_REQUIREMENTS = "High school graduate; reliable transportation; organized, deadline-driven, able to lift 50 lbs.".freeze
  REQUIREMENTS = "You need a high school diploma, a valid driver’s license and reliable transportation. " \
                 "You must be organized, meet deadlines, lift 50 lb and be available to set up and take down events on weeknights and weekends.".freeze
  SUPPORT = "veteran-island-community-support".freeze
  TOURNAMENT = "The annual Ambros Fishing Tournament offers veterans a discount on boat entry.".freeze
  SUPPORT_BODY = "#{TOURNAMENT} In 2025, Ambros donated diapers to Guam Memorial Hospital.".freeze

  # Some object keys and old descriptions contain personal names. Match both by fingerprint.
  MEDIA = {
    "9f22afdf6324aab3cce736c924df901bd1e1560fa7e73b8e15cdf013b2d297df" => [
      "a529a34785bc8bac2646756fb41fc57fd38c546f3c5bd3bf8c7f024eaf68e13a",
      "Ambros crest with the company’s Micronesia and veteran ownership messages."
    ],
    "d8dd3738e1f96f8dde2846682769468097d2480aaae96543679dfe0669164990" => [
      "b6c244afb4802d5517426e022d99dbb848fe5c18f442b28bf2c77595d564c04f",
      "Shimbros Guam logo with a palm tree and sunset."
    ],
    "8595c23ff1fcf15d01d9a911c953281ef9cd97398664d9e4377e6be1cf43fa09" => [
      "210e0f1eeb54af610c61d72cf6907458ca80549c132d2fc2c8ba348905f783eb",
      "Bread & Butter Wines logo"
    ],
    "2814105add48d64d28b6bd8fbb5e1c52c95176556fa0421404d163525c268188" => [
      "0f5fa7d33706127c1eec77f78590fbf49a7b06c34b7612c5a0401ef725cab8a1",
      "Sepia portrait of the Ambros founder in a light shirt."
    ],
    "b56faa4c5a16bda1abea8ecd3f01f7d7cc87ee1232cb4a33a467ac8b73d4e002" => [
      "23065b4f9e830776f57584f500d6ceba3caeee93761343a4dcb3716d7d3c91a4",
      "Signed portrait of an Ambros co-founder."
    ],
    "373f553acdab5a5729b6fa27084b239a2bf6c353f2aa489e19d5e275ae030752" => [
      "5db83362659beae0fa11ea8c911da24febc3c511ac13481b1211406e139d955d",
      "The Ambros crest and Håfa Adai greeting on the red headquarters building in Harmon."
    ],
    "f3f2986ee8cca9fec600b38dc8a1a38ef330f6e8d9a659c6fcc4937c0159b303" => [
      "e53defc5d70a7143f5e3c19571695a16da9275ac3c97e2af6d5140c3e704fe40",
      "The Ambros team in matching red shirts outside the Harmon headquarters."
    ],
    "e915e9513462bf0a2cf62a1cd7321e22f61ec870ebec8930ca6f8496f32fdfbe" => [
      "d76be6108e120a30069b91e2ce5b024c466274f92f290591bc450bf1db71017a",
      "Five people at the ribbon cutting in the entrance to the Harmon warehouse."
    ],
    "141ff631fc1171d5a10e4e2d3087738585462b2b1a2e09db665f3919bc4c0c93" => [
      "8ad10844f5d688412347818dd841e6341169fa2ef7a63e2a55135b404ddd663d",
      "Black-and-white portrait of the Ambros founder wearing glasses and a suit."
    ],
    "e00d0f38898f3fec6df42b8f650ef6dfdfeb2d22b9291a0652d9c41e2ae17b6d" => [
      "24071bf750d643adf578f43ce5d817297684cc4e17b13284da85992374c4887c",
      "A man in a red Ambros shirt standing in front of framed photographs."
    ],
    "cd27502590d8a9033192933f0a0c2b42813b095e8bdedc704665e0d5fd7efe1f" => [
      "b8371d4cf5affc02820c423bc7f368aec5c331d480a62b8b108990499eabbcf3",
      "A person wearing a mask holds a box beside a 3D printer."
    ],
    "1de2216d242e2c1f5af2575c08527c76f5ed31f5372a07fc44ef2a776812e3fc" => [
      "53a5f0c7ac2cdcdb8d53b7e064e8e44bcb4c0e897c99eedc4bda833512818460",
      "Six people beside stacks of relief supplies for Rota in 2018."
    ]
  }.freeze

  module_function

  # Resolve once per run, including an already retired row left by an earlier repair.
  def majuro_redirect(lock: false)
    markets = ServiceMarket.where(slug: [ LEGACY_MAJURO, MAJURO ]).order(:id).lock(lock).index_by(&:slug)
    legacy = markets[LEGACY_MAJURO]
    canonical = markets[MAJURO]
    return {} unless legacy && canonical && MAJURO_NAMES.include?(legacy.name)

    { legacy.id => canonical.id }
  end

  def correct(record, market_redirect: {})
    changes = changes_for(record)
    if record.is_a?(Brand) && market_redirect.any?
      ids = record.service_market_ids
      if ids.any? { |id| market_redirect.key?(id) }
        changes[:service_market_ids] = [ ids, ids.map { |id| market_redirect.fetch(id, id) }.uniq ]
      end
    end
    AmbrosReviewContent.apply_changes(record, changes)
  end

  def changes_for(record)
    case record
    when Brand
      supplier = SUPPLIERS[record.slug]
      if supplier
        summary = "Distributed across Ambros Inc.'s Pacific network by #{supplier.first}. " \
                  "Contact our island sales desk for trade availability and case pack options."
        return { supplier_name: supplier, summary: [ summary, nil ] }
      end
    when ServiceMarket
      return market_changes(record)
    when MediaAsset
      digest, alt = MEDIA[Digest::SHA256.hexdigest(record.object_key)]
      return { alt_text: [ AmbrosReviewContent.fingerprint(digest), alt ] } if digest
    when JobPosting
      return { qualifications: [ OLD_REQUIREMENTS, REQUIREMENTS ] } if record.slug == MARKETING_JOB && record.title == "Marketing Technician"
    when CommunityInitiative
      if record.slug == SUPPORT
        original = AmbrosReviewContent.fingerprint(AmbrosReviewContent::OLD_VETERAN_BODY)
        return { body: [ ->(value) { value == TOURNAMENT || original.call(value) }, SUPPORT_BODY ] }
      end
    end
    {}
  end

  def market_changes(market)
    if market.slug == "fsm-kosrae"
      return { active: [ true, false ] } if [ "Kosrae (FSM)", "Kosrae" ].include?(market.name)
      return {}
    end

    slug = market.slug == LEGACY_MAJURO ? MAJURO : market.slug
    description = MARKET_DESCRIPTIONS[slug]
    return {} unless description

    changes = { description: [ description, nil ] }
    if slug == MAJURO
      # A newer seed may already have its own Majuro entry. Keep both IDs intact in that case.
      if market.slug == LEGACY_MAJURO && MAJURO_NAMES.include?(market.name) && ServiceMarket.exists?(slug: MAJURO)
        return { active: [ true, false ] }
      end
      changes[:name] = MAJURO_NAMES
      changes[:slug] = [ LEGACY_MAJURO, MAJURO ] if MAJURO_NAMES.include?(market.name)
    end
    changes
  end
end
