# Where free mail-in entries and rules requests go: the Guam headquarters address from the Islands
# screen (the guam-hq island), the same one promotions' free-entry text uses. When the island has
# no address yet, or still holds a sample one, the text names where to find it instead, so a
# published page never shows a bracketed placeholder.
module HeadquartersMailingAddress
  HQ_SLUG = "guam-hq".freeze
  FALLBACK = "the Ambros Inc. headquarters mailing address listed on the Ambros Inc. website".freeze

  module_function

  # "Ambros Inc., 124 Example Road, Tamuning, GU 96913", or nil when there's no usable address.
  def line(address = Branch.find_by(slug: HQ_SLUG)&.address)
    parts = address.to_s.split(/\r?\n/).map(&:strip).reject(&:empty?)
    return nil if parts.empty? || parts.first.downcase.start_with?("sample address")

    "Ambros Inc., #{parts.join(', ')}"
  end

  # What a rules page or free-entry paragraph says: the address, or where to find it.
  def for_rules(address = Branch.find_by(slug: HQ_SLUG)&.address)
    line(address) || FALLBACK
  end
end
