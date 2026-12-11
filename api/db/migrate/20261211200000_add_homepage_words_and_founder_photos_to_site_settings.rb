# Slice W2: the homepage stops hard-coding what staff expect to manage.
#
#   site_settings.then_now_heading / then_now_lede      the "Then and now" heading and line under it
#   site_settings.then_caption_title / _text           the caption under the "then" photo
#   site_settings.now_caption_title / _text            the caption under the "now" photo
#   site_settings.company_cards                        the four island company cards (name, detail,
#                                                      "since" line), keyed by the island's slug
#   site_settings.founder_media_id                     the founder portrait (homepage and /about)
#   site_settings.founder_family_media_id              the 1986 family photo beside it
#
# Each copy column is filled with the words the homepage shows today, so nothing changes on the
# site at deploy. The two photo columns are filled from the history stop the homepage used to find
# by guessing from its slug (the founding stop, "1949", or a photo key with "ambrosio"; the family
# stop, "1986", "busch-shimizu" or "shimizu-family"), so the same photos stay up; after this the
# homepage reads only these columns. The HQ address and phone now come from the Guam island
# record, so it gets today's address and phone only where they are still blank.
#
# Live-table safety: nullable columns with no default (catalog only), foreign keys added NOT VALID
# (brief lock, no scan) and validated afterwards without blocking writes, indexes built
# CONCURRENTLY. No DDL transaction, and every step is idempotent, so a retried deploy is safe.
class AddHomepageWordsAndFounderPhotosToSiteSettings < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  COPY = {
    then_now_heading: "Same family. New address.",
    then_now_lede: "Drag across the photo. On the left, the Ypao Road warehouse the team rebuilt after " \
                   "Typhoon Karen. On the right, the Harmon headquarters, opened in 2014.",
    then_caption_title: "Then · Ypao Road, Tamuning",
    then_caption_text: "The warehouse rebuilt after Super Typhoon Karen in 1962.",
    now_caption_title: "Now · Harmon Industrial Park",
    now_caption_text: "The 60,000 sq ft headquarters, opened in 2014."
  }.freeze

  COMPANY_CARDS = [
    { branch_slug: "guam-hq", name: "Ambros Inc.", detail: "Headquarters, Harmon Industrial Park",
      label: "Guam · since 1949" },
    { branch_slug: "saipan-marpac", name: "MarPac", detail: "Marianas Pacific Distributors",
      label: "Saipan, Tinian & Rota · since 1974" },
    { branch_slug: "palau-shimbros", name: "Shimbros", detail: "Shimbros International",
      label: "Koror, Palau · since 1990" },
    { branch_slug: "american-samoa-sopac", name: "SoPac", detail: "South Pacific Distributors",
      label: "Pago Pago, American Samoa · since 2014" }
  ].freeze

  PHOTO_COLUMNS = %i[founder_media_id founder_family_media_id].freeze

  GUAM_ADDRESS = "Harmon Industrial Park\n124 Chalan Achote Drive\nTamuning, Guam 96913".freeze
  GUAM_PHONE = "(671) 477-1826".freeze

  def up
    COPY.each_key do |column|
      add_column :site_settings, column, :string unless column_exists?(:site_settings, column)
    end
    add_column :site_settings, :company_cards, :jsonb unless column_exists?(:site_settings, :company_cards)

    PHOTO_COLUMNS.each do |column|
      add_column :site_settings, column, :bigint unless column_exists?(:site_settings, column)
      unless foreign_key_exists?(:site_settings, :media_assets, column: column)
        add_foreign_key :site_settings, :media_assets, column: column, on_delete: :nullify, validate: false
      end
      validate_foreign_key :site_settings, :media_assets, column: column
      add_index :site_settings, column, if_not_exists: true, algorithm: :concurrently
    end

    transaction { backfill! }
  end

  def down
    PHOTO_COLUMNS.each do |column|
      remove_index :site_settings, column, if_exists: true, algorithm: :concurrently
      remove_foreign_key :site_settings, column: column if foreign_key_exists?(:site_settings, :media_assets, column: column)
      remove_column :site_settings, column if column_exists?(:site_settings, column)
    end
    remove_column :site_settings, :company_cards if column_exists?(:site_settings, :company_cards)
    COPY.each_key { |column| remove_column :site_settings, column if column_exists?(:site_settings, column) }
    # The Guam island's address and phone stay: staff may have edited them since.
  end

  private

  def backfill!
    COPY.each do |column, text|
      execute "UPDATE site_settings SET #{column} = #{quote(text)} WHERE #{column} IS NULL"
    end
    execute "UPDATE site_settings SET company_cards = #{quote(COMPANY_CARDS.to_json)}::jsonb WHERE company_cards IS NULL"

    founder_id, family_id = guessed_founder_photos
    execute "UPDATE site_settings SET founder_media_id = #{Integer(founder_id)} WHERE founder_media_id IS NULL" if founder_id
    execute "UPDATE site_settings SET founder_family_media_id = #{Integer(family_id)} WHERE founder_family_media_id IS NULL" if family_id

    execute <<~SQL.squish
      UPDATE branches SET address = #{quote(GUAM_ADDRESS)}
      WHERE slug = 'guam-hq' AND (address IS NULL OR btrim(address) = '')
    SQL
    execute <<~SQL.squish
      UPDATE branches SET phone = #{quote(GUAM_PHONE)}
      WHERE slug = 'guam-hq' AND (phone IS NULL OR btrim(phone) = '')
    SQL
  end

  # Today's homepage guess (HomePage.tsx findFounderMedia / findFamilyMedia), frozen here: the first
  # visible stop on the road, in road order, whose slug or main photo matches.
  def guessed_founder_photos
    rows = select_rows(<<~SQL.squish)
      SELECT m.era_slug, m.media_id, a.object_key
      FROM history_milestones m
      LEFT JOIN media_assets a ON a.id = m.media_id
      WHERE m.active = TRUE
      ORDER BY m.sort_order ASC, m.id ASC
    SQL

    founder = rows.find do |slug, _id, key|
      slug.to_s.downcase.include?("1949") || key.to_s.downcase.include?("ambrosio")
    end
    family = rows.find { |slug, _id, key| "#{slug} #{key}".downcase.match?(/1986|busch-shimizu|shimizu-family/) }
    [ founder&.dig(1), family&.dig(1) ]
  end
end
