# A Rewards shop category (slice C1-Shop): one "Shop all" row on Current Guam. Staff add, rename,
# reorder and hide them in the admin's Rewards shop.
#
# Rules kept here and in the database:
#   * the slug is made from the name when the category is created and never changes, so links to
#     /rewards/shop/<slug> keep working after a rename;
#   * "new", "all" and "drop" are never slugs: the catalog adds the first two rows itself ("New
#     this week" from each item's New flag, and "All"), and "drop" marks a drop's draw in Current;
#   * "Prize drawings" is the one system category (slug "raffle"): it can be renamed or hidden but
#     never deleted, and only prize drawings use it (reward_items_raffle_category_matches_kind);
#   * a category any item uses, as its category or under "Also show it under", can't be deleted
#     (the two foreign keys refuse it too): hide it instead.
class RewardCategory < ApplicationRecord
  SYSTEM_SLUG = "raffle".freeze
  RESERVED_SLUGS = %w[new all drop].freeze
  NAME_MAX = 40
  SLUG_MAX = 40
  # Today's five, which 20261211170000 also inserts (seeds and specs call ensure_defaults!).
  DEFAULTS = [
    { slug: "hats", name: "Hats", sort_order: 10 },
    { slug: "shirts", name: "Shirts", sort_order: 20 },
    { slug: "outdoor", name: "Outdoor", sort_order: 30 },
    { slug: "holiday", name: "Holiday", sort_order: 40 },
    { slug: SYSTEM_SLUG, name: "Prize drawings", sort_order: 50, system: true }
  ].freeze
  # The rows the catalog computes, around the stored ones.
  NEW_ROW = { id: "new", label: "New this week" }.freeze
  ALL_ROW = { id: "all", label: "All" }.freeze

  has_many :reward_items, foreign_key: :category_id, inverse_of: :reward_category, dependent: :restrict_with_error
  has_many :reward_item_categories, dependent: :restrict_with_error

  attr_readonly :slug, :system

  before_validation :normalize_fields
  # The database refuses it too (reward_categories_guard).
  before_destroy :keep_system_category, prepend: true

  validates :name, presence: true, length: { maximum: NAME_MAX },
                   uniqueness: { case_sensitive: false, message: "is already used by another category" }
  validates :slug, presence: true, uniqueness: true, length: { maximum: SLUG_MAX },
                   format: { with: /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/ }, unless: -> { name.blank? && new_record? }
  validates :sort_order, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validate :slug_not_reserved

  scope :ordered, -> { order(:sort_order, :id) }
  scope :shown, -> { where(active: true) }

  def self.system_category
    find_by(system: true)
  end

  # Makes sure Prize drawings exists, and gives an empty shop its four starting categories. Once
  # staff have any category of their own, their choices stand: a starting category they deleted
  # isn't put back, and a name they reused (a renamed category now called "Hats") never collides,
  # since every conflict is skipped (ON CONFLICT DO NOTHING, on any unique index).
  def self.ensure_defaults!
    now = Time.current
    rows = DEFAULTS.map { |row| { system: false, active: true, created_at: now, updated_at: now }.merge(row) }
    rows = rows.select { |row| row[:system] } if where(system: false).exists?
    insert_all(rows)
  end

  # The "Shop all" rows members see, in order: "New this week", the shown categories, then "All".
  def self.catalog_rows
    [ NEW_ROW, *shown.ordered.map { |category| { id: category.slug, label: category.name } }, ALL_ROW ]
  end

  # A free slug from a name: "Beach Gear" -> "beach-gear", then "-2", "-3"... if taken or reserved.
  # A name with no letters or digits to use gets "category-1", "category-2"...
  def self.slug_from_name(name)
    base = I18n.transliterate(name.to_s).downcase.gsub(/[^a-z0-9]+/, "-").gsub(/\A-+|-+\z/, "")[0, SLUG_MAX - 4]
    base = base.to_s.sub(/-+\z/, "")
    numbered_only = base.empty?
    base = "category" if numbered_only
    taken = where("slug = :base OR slug LIKE :like", base: base, like: "#{sanitize_sql_like(base)}-%").pluck(:slug).to_set
    taken.merge(RESERVED_SLUGS).add(SYSTEM_SLUG)
    return base unless numbered_only || taken.include?(base)

    ((numbered_only ? 1 : 2)..).lazy.map { |n| "#{base}-#{n}" }.find { |candidate| !taken.include?(candidate) }
  end

  # { category_id => items using it }, as their category or under "Also show it under", each item
  # counted once, from one grouped query for the whole list.
  def self.item_counts(ids)
    return {} if ids.empty?

    list = ids.map { |id| Integer(id) }.join(", ")
    counts = connection.select_rows(<<~SQL.squish).to_h { |id, count| [ id.to_i, count.to_i ] }
      SELECT category_id, COUNT(DISTINCT item_id) FROM (
        SELECT category_id, id AS item_id FROM reward_items WHERE category_id IN (#{list})
        UNION ALL
        SELECT reward_category_id, reward_item_id FROM reward_item_categories WHERE reward_category_id IN (#{list})
      ) uses GROUP BY category_id
    SQL
    ids.index_with { |id| counts.fetch(id, 0) }
  end

  def self.human_attribute_name(attribute, options = {})
    attribute.to_s == "slug" ? "Web address" : super
  end

  private

  def normalize_fields
    self.name = name.to_s.squish.presence
    self.slug = self.class.slug_from_name(name) if new_record? && slug.blank? && name.present?
  end

  def keep_system_category
    return unless system?

    errors.add(:base, "Prize drawings is built in, so it can't be deleted")
    throw :abort
  end

  def slug_not_reserved
    return unless will_save_change_to_slug? || new_record?

    errors.add(:slug, "can't be #{slug}") if RESERVED_SLUGS.include?(slug)
    errors.add(:slug, "belongs to Prize drawings") if slug == SYSTEM_SLUG && !system?
  end
end
