require "uri"

# A Current Guam Rewards shop item (spec §3 reward_items): merch picked up at a store, or a raffle
# entry. Compliance rules kept in code whatever a role allows:
#   * no tobacco brand, ever (validation here, plus the enforce_reward_item_brand_not_tobacco
#     trigger, which also refuses a brand whose category it can't read);
#   * stock_qty never goes below zero (validation, plus CHECK stock_qty >= 0);
#   * raffle items carry the demo notice until counsel signs the official rules (AMOE), and
#     PLATFORM_MODE=production refuses raffle entries until the item has both its official rules
#     URL and its free-entry (SASE/AMOE) instructions. Preview and development keep demo entries.
class RewardItem < ApplicationRecord
  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  KINDS = %w[merch raffle].freeze
  CATEGORIES = %w[hats shirts outdoor holiday raffle].freeze
  MERCH_CATEGORIES = %w[hats shirts outdoor holiday].freeze
  # "Shop all" rows, in order. "new" is the is_new flag, not a stored category.
  SHOP_CATEGORIES = [
    { id: "new", label: "New this week" },
    { id: "hats", label: "Hats" },
    { id: "shirts", label: "Shirts" },
    { id: "outdoor", label: "Outdoor" },
    { id: "holiday", label: "Holiday" },
    { id: "raffle", label: "Raffles" }
  ].freeze
  RAFFLE_DEMO_NOTICE = Promotion::RAFFLE_DEMO_NOTICE
  ELIGIBILITY_NOTE = Promotion::ELIGIBILITY_NOTE
  MAX_SIZES = 8
  SIZE_FORMAT = /\A[A-Za-z0-9 .\/-]{1,12}\z/
  IMAGE_PATH_FORMAT = %r{\A[a-z0-9][a-z0-9/._-]{0,200}\z}
  RULES_URL_FORMAT = %r{\Ahttps://\S+\z}
  # A staff-set stock ceiling far below the integer column's range, so restoring every pending
  # pickup (+1 each) can never overflow.
  MAX_STAFF_STOCK = 1_000_000
  # No "." or ".." segments and no "//": the path must stay inside the Current Guam media prefix.
  IMAGE_PATH_TRAVERSAL = %r{(\A|/)\.{1,2}(/|\z)|//}

  belongs_to :brand, optional: true
  belongs_to :media, class_name: "MediaAsset", optional: true
  belongs_to :created_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :updated_by_staff_user, class_name: "StaffUser", optional: true
  has_many :reward_redemptions, dependent: :restrict_with_error

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true, format: { with: SLUG_FORMAT }, length: { maximum: 80 }
  validates :title, presence: true, length: { maximum: 120 }
  validates :short_name, presence: true, length: { maximum: 60 }
  validates :description, length: { maximum: 1000 }, allow_nil: true
  validates :kind, inclusion: { in: KINDS }
  validates :category, inclusion: { in: CATEGORIES }
  validates :points_cost, numericality: { only_integer: true, greater_than_or_equal_to: 1, less_than_or_equal_to: 100_000 }
  validates :stock_qty, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validates :per_member_limit, numericality: { only_integer: true, greater_than_or_equal_to: 1 }, allow_nil: true
  validates :position, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validates :image_path, format: { with: IMAGE_PATH_FORMAT }, allow_nil: true
  validate :validate_image_path_segments
  validate :validate_staff_stock_ceiling
  validates :image_alt, length: { maximum: 200 }, allow_nil: true
  validates :official_rules_url, length: { maximum: 500 }, allow_nil: true
  validate :validate_official_rules_url
  validates :sase_amoe_instructions, length: { maximum: 4000 }, allow_nil: true
  validate :validate_kind_category
  validate :validate_also_in
  validate :validate_sizes
  validate :brand_is_not_tobacco
  validate :validate_media
  validate :refuse_sample_in_production

  scope :active, -> { where(active: true) }
  scope :ordered, -> { order(:points_cost, :position, :id) }
  scope :publicly_visible, lambda { |mode: PlatformMode.current|
    rel = active
    rel = rel.where(is_sample: false) if mode.to_s == "production"
    rel
  }

  # Media ids (of `ids`) a Rewards item may show right now: the promotion-hero rule, read live, so
  # an asset whose rights or flags changed after it was attached stops being published.
  def self.publishable_media_ids(ids, mode: PlatformMode.current)
    ids = Array(ids).compact.uniq
    return Set.new if ids.empty?

    Promotion.eligible_hero_media(mode: mode).where(id: ids).pluck(:id).to_set
  end

  def raffle?
    kind == "raffle"
  end

  def merch?
    kind == "merch"
  end

  def sizes
    Array(sizes_json)
  end

  def out_of_stock?
    merch? && stock_qty.to_i <= 0
  end

  # Both legal pieces a live raffle needs: the official rules and the free-entry (AMOE) method.
  # A stored link that the member app couldn't open doesn't count: rules must actually be reachable.
  def raffle_rules_ready?
    self.class.openable_rules_url?(official_rules_url) && sase_amoe_instructions.present?
  end

  # https, a host, and a port a browser accepts (1–65535).
  def self.openable_rules_url?(url)
    return false if url.blank? || !RULES_URL_FORMAT.match?(url)

    uri = URI.parse(url)
    uri.is_a?(URI::HTTPS) && uri.host.present? && uri.port.between?(1, 65_535)
  rescue URI::InvalidURIError
    false
  end

  # Entries are open everywhere but production; production needs the rules and AMOE first.
  def raffle_entries_open?(mode: PlatformMode.current, at: Time.current)
    return false unless raffle?
    return false if draw_at && at >= draw_at

    mode.to_s != "production" || raffle_rules_ready?
  end

  def raffle_entries_closed_reason(mode: PlatformMode.current, at: Time.current)
    return nil unless raffle?
    return "draw_passed" if draw_at && at >= draw_at
    return "rules_required" unless raffle_entries_open?(mode: mode, at: at)

    nil
  end

  # The demo notice every raffle carries, except a production raffle whose rules and AMOE are set.
  def raffle_notice(mode: PlatformMode.current)
    return nil unless raffle?
    return nil if mode.to_s == "production" && raffle_rules_ready?

    RAFFLE_DEMO_NOTICE
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase.presence
    self.title = title.to_s.strip.presence
    self.short_name = short_name.to_s.strip.presence
    self.description = description.to_s.strip.presence
    self.image_path = image_path.to_s.strip.presence
    self.image_alt = image_alt.to_s.strip.presence
    self.official_rules_url = official_rules_url.to_s.strip.presence
    self.sase_amoe_instructions = sase_amoe_instructions.to_s.strip.presence
    self.also_in_categories = Array(also_in_categories).map { |c| c.to_s.strip }.reject(&:empty?).uniq
    self.sizes_json = Array(sizes_json).map { |s| s.to_s.strip }.reject(&:empty?).uniq if sizes_json.is_a?(Array)
    self.category = "raffle" if kind == "raffle" && category.blank?
  end

  def validate_kind_category
    return unless KINDS.include?(kind) && CATEGORIES.include?(category)
    return if (kind == "raffle") == (category == "raffle")

    errors.add(:category, kind == "raffle" ? "must be Raffles for a raffle item" : "can't be Raffles for merch")
  end

  def validate_also_in
    extra = also_in_categories - MERCH_CATEGORIES
    errors.add(:also_in_categories, "can only list Hats, Shirts, Outdoor or Holiday") if extra.any?
  end

  def validate_sizes
    unless sizes_json.is_a?(Array)
      errors.add(:sizes_json, "must be a list of sizes")
      return
    end
    errors.add(:sizes_json, "can list at most #{MAX_SIZES} sizes") if sizes.size > MAX_SIZES
    errors.add(:sizes_json, "has an invalid size") unless sizes.all? { |s| s.is_a?(String) && SIZE_FORMAT.match?(s) }
    errors.add(:sizes_json, "can't be set on a raffle item") if raffle? && sizes.any?
    errors.add(:draw_at, "is only for raffle items") if draw_at.present? && !raffle?
  end

  def brand_is_not_tobacco
    return if brand_id.nil?

    if brand.nil?
      errors.add(:brand_id, "doesn't exist")
    elsif brand.tobacco_listing?
      errors.add(:brand_id, "cannot be a tobacco brand (tobacco is never in the Rewards shop)")
    end
  end

  # An https link with a real host ("https://?" is refused), the same rule as Brand#external_url.
  def validate_official_rules_url
    return if official_rules_url.nil?

    return if self.class.openable_rules_url?(official_rules_url)

    errors.add(:official_rules_url, "must be an https:// link")
  end

  def validate_image_path_segments
    return if image_path.nil? || !IMAGE_PATH_TRAVERSAL.match?(image_path)

    errors.add(:image_path, "can't contain . or .. segments")
  end

  # Only a raise is capped (a booking's -1 is always fine, even above the ceiling after refunds).
  def validate_staff_stock_ceiling
    return unless stock_qty.is_a?(Integer) && stock_qty > MAX_STAFF_STOCK
    return if persisted? && stock_qty_was.is_a?(Integer) && stock_qty <= stock_qty_was

    errors.add(:stock_qty, "can be at most #{MAX_STAFF_STOCK}")
  end

  # Same photo rule as a promotion hero: never minors or tobacco, cleared for production.
  def validate_media
    return if media_id.nil?
    return if Promotion.eligible_hero_media.exists?(id: media_id)

    errors.add(:media_id, "can't be used on a Rewards item (minors, tobacco or uncleared rights)")
  end

  def refuse_sample_in_production
    return unless is_sample? && active? && PlatformMode.current == "production"

    errors.add(:is_sample, "sample items can't be published in production")
  end
end
