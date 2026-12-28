# Match complete legacy values, both on preview and when loading older CMS exports.
module AmbrosReviewR3Facts
  OLD_LEGAL = {
    terms_markdown: "91aea28500527db40e8802b19c5c923459a35e87ab16ce16ac18c481d9d52fe2",
    privacy_markdown: "6e06fab2998d3b2540b48f5fc4f9fd232c1435c137f9b540a374536ea8ce86ae",
    applicant_privacy_notice: "08e5f64c93ae4a86b41decfd62c78bac23256a1644c5e5a81793e1e863e71529"
  }.freeze
  PROFILE_SLUG = "81ac60a4a13ca6cd151ce49d9df812dfe0ed9d67745c7755d199be90d9e8b0f5".freeze
  STORIES = {
    "irecycle-guam" => [
      "f661660b4df2a49802036a34f3cbe74b58587f9372c728c37bd5b4975519e6f4",
      "In 2007, Ambros helped start i*recycle. The program collects aluminum cans to raise money for Guam schools."
    ],
    "emergency-typhoon-water-relief" => [
      "73693cd1fcfe0750dc05004c2ffcba7e79b02421375cfb38c41b9660df129d91",
      "In 2023, Ambros helped distribute canned drinking water on Guam after Typhoon Mawar."
    ]
  }.freeze

  module_function

  def correct(record)
    changes = case record
    when SiteSetting
      OLD_LEGAL.to_h do |field, digest|
        [ field, [ AmbrosReviewContent.fingerprint(digest), SiteSetting::DEFAULT_ATTRIBUTES.fetch(field) ] ]
      end
    when LeadershipProfile
      return {} unless AmbrosReviewContent.fingerprint(PROFILE_SLUG).call(record.slug)
      { title: [ "Chief Executive Officer", "" ] }
    when Brand
      return {} unless record.slug == "angels-ink"
      # Also handle a database that already received the earlier supplier correction.
      prior = AmbrosReviewFacts.changes_for(record)
      old_supplier = prior.fetch(:supplier_name).first
      prior.merge(supplier_name: [ ->(value) { [ old_supplier, "Wente Family Estates" ].include?(value) }, nil ])
    when CommunityInitiative
      digest, body = STORIES[record.slug]
      return {} unless digest
      { body: [ AmbrosReviewContent.fingerprint(digest), body ] }
    else
      {}
    end
    AmbrosReviewContent.apply_changes(record, changes)
  end
end
