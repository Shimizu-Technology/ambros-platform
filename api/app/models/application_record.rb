class ApplicationRecord < ActiveRecord::Base
  primary_abstract_class

  # A web-address part made from words ("Warehouse Associate" -> "warehouse-associate"), with -2,
  # -3... when this table already has it, so staff never type one (slice C1-HR). The table needs
  # a `slug` column.
  def self.unique_slug_for(words, fallback:)
    base = I18n.transliterate(words.to_s).downcase.gsub(/[^a-z0-9]+/, "-").gsub(/\A-+|-+\z/, "")
    base = base.first(80).sub(/-+\z/, "").presence || fallback
    taken = unscoped.where("slug = :base OR slug LIKE :like", base: base, like: "#{sanitize_sql_like(base)}-%")
                    .pluck(:slug).to_set
    return base unless taken.include?(base)

    (2..).each { |n| return "#{base}-#{n}" unless taken.include?("#{base}-#{n}") }
  end
end
