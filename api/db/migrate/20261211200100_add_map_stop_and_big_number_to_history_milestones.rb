# Slice W3: a history stop says where it is on the map, and which big number it shows, instead of
# the public site guessing both from words in its slug.
#
#   history_milestones.map_stop            where the stop lights up on the History map (one of
#                                          HistoryMilestone::MAP_STOPS), or NULL: not on the map
#   history_milestones.big_number          the big number on the stop's card ("500"); NULL shows
#                                          the year, as before
#   history_milestones.big_number_caption  the words under the big number
#
# 20261211200200 fills them in from today's guesses, so the map shows the same stops after deploy.
#
# Live-table safety: nullable columns with no default (catalog only), the CHECKs added NOT VALID
# (brief lock, no scan) and validated afterwards without blocking writes. No DDL transaction, and
# every step is idempotent, so a retried deploy is safe.
class AddMapStopAndBigNumberToHistoryMilestones < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  # Kept in step with HistoryMilestone::MAP_STOPS (spec/models/history_milestone_spec.rb).
  MAP_STOPS = %w[
    east_hagatna asan tamuning anigua harmon guam_island_wide micronesia
    saipan palau american_samoa harmon_american_samoa all_islands
  ].freeze

  CHECKS = {
    "history_milestones_map_stop_known" => "map_stop IS NULL OR map_stop IN (#{MAP_STOPS.map { |s| "'#{s}'" }.join(', ')})",
    "history_milestones_big_number_length" => "big_number IS NULL OR char_length(big_number) <= 16",
    "history_milestones_big_number_caption_length" => "big_number_caption IS NULL OR char_length(big_number_caption) <= 120"
  }.freeze

  def up
    add_column :history_milestones, :map_stop, :string unless column_exists?(:history_milestones, :map_stop)
    add_column :history_milestones, :big_number, :string unless column_exists?(:history_milestones, :big_number)
    unless column_exists?(:history_milestones, :big_number_caption)
      add_column :history_milestones, :big_number_caption, :string
    end

    CHECKS.each do |name, expression|
      unless check_constraint_exists?(:history_milestones, name: name)
        add_check_constraint :history_milestones, expression, name: name, validate: false
      end
      validate_check_constraint :history_milestones, name: name
    end
  end

  def down
    CHECKS.each_key { |name| remove_check_constraint :history_milestones, name: name, if_exists: true }
    %i[big_number_caption big_number map_stop].each do |column|
      remove_column :history_milestones, column if column_exists?(:history_milestones, column)
    end
  end
end
