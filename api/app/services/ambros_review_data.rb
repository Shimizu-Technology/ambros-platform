# Shared by the preview repair and imports of older CMS bundles.
module AmbrosReviewData
  MISMATCHED_PHOTOS = {
    "emergency-typhoon-water-relief" => "poc-v1/ambros-site/gmh-meals-2020.jpg",
    "veteran-island-community-support" => "poc-v1/ambros-site/gmh-diaper-donation-2025.jpg"
  }.freeze
  SUPPLIERS = {
    "conciere" => "LeVecke Beverage Group",
    "angels-ink" => "Wente Family Estates",
    "arizona-hard" => nil
  }.freeze
  ALT_TEXT = {
    "poc-v1/ambros-mosaic/ambros-leadership-red-shirts.jpg" =>
      "Ten Ambros managers and family members in matching red shirts outside the Harmon headquarters.",
    "poc-v1/ambros-mosaic/ambrosio-portrait-guampedia.jpg" =>
      "Black-and-white head-and-shoulders portrait of Ambrosio Torres Shimizu."
  }.freeze

  module_function

  def correct(record)
    changes = case record
    when CommunityInitiative
      key = MISMATCHED_PHOTOS[record.slug]
      return {} unless key
      { media_id: [ ->(_) { record.media&.object_key == key }, nil ] }
    when MediaAsset
      return {} unless ALT_TEXT.key?(record.object_key)
      revise(record, :alt_text, ALT_TEXT.fetch(record.object_key))
    when Brand
      return {} unless SUPPLIERS.key?(record.slug)
      revise(record, :supplier_name, SUPPLIERS.fetch(record.slug))
    else
      {}
    end
    AmbrosReviewContent.apply_changes(record, changes)
  end

  # The preview may still have the original field or the value from review_r2_facts.
  # Reuse its exact matches, including the guard for generated brand summaries.
  def revise(record, field, replacement)
    changes = AmbrosReviewFacts.changes_for(record)
    original, previous = changes.fetch(field)
    changes[field] = [ ->(value) { value == previous || original === value }, replacement ]
    changes
  end
end
