namespace :ambros do
  desc "Check sample job notes, export stop and homepage copy. Set DRY_RUN=0 to apply."
  task review_r4_fixes: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("ambros:review_r4_fixes")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    scopes = [
      SiteSetting.all,
      JobPosting.where(slug: AmbrosReviewR4Fixes::JOB_NOTES.keys),
      HistoryMilestone.where(era_slug: AmbrosReviewR4Fixes::EXPORT_STOP)
    ]
    changes = []
    ActiveRecord::Base.transaction(requires_new: true) do
      scopes.each do |scope|
        scope.order(:id).lock(!dry_run).each do |record|
          AmbrosReviewR4Fixes.correct(record)
          next unless record.changed?

          record.changed.each { |field| changes << "#{record.class.name} id=#{record.id} #{field}" }
          next if dry_run

          attrs = record.changed.index_with { |field| record[field] }
          record.update_columns(attrs.merge(updated_at: Time.current))
        end
      end
    end
    changes.each { |change| puts "#{dry_run ? "Would update" : "Updated"} #{change}" }
    puts "#{changes.size} field(s) #{dry_run ? "would change" : "changed"}"
  end
end
