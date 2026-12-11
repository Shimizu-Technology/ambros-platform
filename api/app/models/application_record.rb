class ApplicationRecord < ActiveRecord::Base
  primary_abstract_class

  # A web address the caller chose that another record already has.
  class SlugTaken < StandardError; end

  FRESH_SLUG_ATTEMPTS = 5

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

  # Saves a new record (and whatever the block writes, such as its audit entry) in one transaction.
  # Two people saving "Driver" at once can both be handed "driver": with a made-up address
  # (auto_slug) the loser gets a fresh one and tries again, up to 5 times; with an address the
  # caller chose, SlugTaken.
  def save_new_with_fresh_slug!(auto_slug:)
    attempts = 0
    begin
      attempts += 1
      transaction do
        save!
        yield if block_given?
      end
    rescue ActiveRecord::RecordNotUnique => e
      raise unless e.message.include?("slug")
      raise SlugTaken unless auto_slug && attempts < FRESH_SLUG_ATTEMPTS

      self.slug = nil
      retry
    rescue ActiveRecord::RecordInvalid => e
      raise unless e.record.errors.of_kind?(:slug, :taken)
      raise SlugTaken unless auto_slug
      # Other problems (no title, say) are reported as they are, not retried.
      raise unless e.record.errors.attribute_names == [ :slug ]
      raise SlugTaken unless attempts < FRESH_SLUG_ATTEMPTS

      self.slug = nil
      retry
    end
    self
  end
end
