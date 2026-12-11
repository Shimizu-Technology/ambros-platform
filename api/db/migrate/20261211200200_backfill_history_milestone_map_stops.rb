# Slice W3: fills in each history stop's map place and big number from the guesses the public site
# made until now, so the History map and the stop cards look exactly the same after deploy. After
# this the site reads only the columns, and the guessing code is gone.
#
# The two guesses are frozen here, word for word:
# - the map (GuamVillageRouteMap.tsx resolveMilestoneMapTarget): the first rule whose words appear
#   in "<era slug> <year> <place>";
# - the big number (HeritageRoadTimeline.tsx plateFor): the first rule whose words appear in
#   "<era slug> <main photo key>".
# Only empty columns are filled, so a rerun (or a stop staff already set) is left alone. The way
# down empties only the values this migration would have set.
class BackfillHistoryMilestoneMapStops < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  PLATES = [
    [ ->(key) { key.include?("1949") }, "500", "cases in the first shipment, sold out in two days" ],
    [ ->(key) { key.include?("1984-export") || key.include?("award-1984") }, "1984", "Export Wholesaler of the Year" ],
    [ ->(key) { key.include?("1998-hall-of-fame") || key.include?("gcoc-cert") }, "1998", "Guam Business Hall of Fame" ],
    [ ->(key) { key.include?("mawar") || key.include?("2023") }, "100,000+", "cans of drinking water delivered after Typhoon Mawar" ]
  ].freeze

  def self.any?(key, *words) = words.any? { |word| key.include?(word) }

  # [map_stop, words]: the first rule with a matching word wins (the 2014 rule is split below).
  def self.guess_map_stop(era_slug, year_label, stop_location)
    key = "#{era_slug} #{year_label} #{stop_location}".downcase
    return "east_hagatna" if any?(key, "1949", "east hag", "east agana")
    return "asan" if any?(key, "1950", "asan")
    return "tamuning" if any?(key, "1962", "1965", "ypao", "tamuning", "1973")
    return "saipan" if any?(key, "1974", "saipan", "marpac", "cnmi", "tinian", "rota")
    if any?(key, "1977", "1982", "1983", "yap", "pohnpei", "chuuk", "kosrae", "majuro", "ebeye", "marshall", "fsm", "rmi",
            "micronesia")
      return "micronesia"
    end
    return "anigua" if any?(key, "1984", "1986", "1998", "anigua")
    return "palau" if any?(key, "1990", "palau", "koror", "malakal", "shimbros")
    return "guam_island_wide" if any?(key, "2007", "irecycle")

    if any?(key, "2014", "harmon", "sopac", "samoa", "pago", "tafuna")
      harmon = any?(key, "harmon", "2014")
      samoa = any?(key, "2014", "sopac", "samoa", "pago", "tafuna")
      return "harmon_american_samoa" if harmon && samoa

      return harmon ? "harmon" : "american_samoa"
    end
    return "all_islands" if any?(key, "2023", "2024", "mawar", "75th", "all four")

    nil
  end

  def self.guess_plate(era_slug, media_object_key)
    key = "#{era_slug} #{media_object_key}".downcase
    PLATES.find { |rule, _big, _caption| rule.call(key) }&.drop(1)
  end

  def up
    transaction do
      rows.each do |id, era_slug, year_label, stop_location, media_key, map_stop, big_number|
        updates = {}
        guessed_stop = self.class.guess_map_stop(era_slug, year_label, stop_location)
        updates[:map_stop] = guessed_stop if map_stop.nil? && guessed_stop
        big, caption = self.class.guess_plate(era_slug, media_key)
        updates.merge!(big_number: big, big_number_caption: caption) if big_number.nil? && big
        next if updates.empty?

        sets = updates.map { |column, value| "#{column} = #{quote(value)}" }.join(", ")
        execute "UPDATE history_milestones SET #{sets} WHERE id = #{Integer(id)}"
      end
    end
  end

  # Each value is cleared only while it is still the one this migration filled in, so a big
  # number or caption staff changed since stays.
  def down
    transaction do
      rows.each do |id, era_slug, year_label, stop_location, media_key, map_stop, big_number, big_number_caption|
        sets = []
        sets << "map_stop = NULL" if map_stop && map_stop == self.class.guess_map_stop(era_slug, year_label, stop_location)
        big, caption = self.class.guess_plate(era_slug, media_key)
        sets << "big_number = NULL" if big && big_number == big
        sets << "big_number_caption = NULL" if caption && big_number_caption == caption
        execute "UPDATE history_milestones SET #{sets.join(', ')} WHERE id = #{Integer(id)}" if sets.any?
      end
    end
  end

  private

  def rows
    select_rows(<<~SQL.squish)
      SELECT m.id, m.era_slug, m.year_label, m.stop_location, a.object_key, m.map_stop, m.big_number,
             m.big_number_caption
      FROM history_milestones m
      LEFT JOIN media_assets a ON a.id = m.media_id
      ORDER BY m.id
    SQL
  end
end
