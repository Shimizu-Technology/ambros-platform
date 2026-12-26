namespace :ambros do
  desc "Correct unchanged Ambros preview content (DRY_RUN=1 lists changes without saving)"
  task review_r1_content: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("ambros:review_r1_content")
    dry_run = ENV.fetch("DRY_RUN", "0")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(dry_run)

    changes = []
    ActiveRecord::Base.transaction do
      [
        SiteSetting.all,
        Branch.where(slug: AmbrosReviewContent::BRANCH_ZONES.keys),
        Brand.where(slug: AmbrosReviewContent::LOGO_BATCH),
        HistoryMilestone.where(era_slug: AmbrosReviewContent::HISTORY.keys),
        CommunityInitiative.where(slug: %w[irecycle-guam veteran-island-community-support]),
        JobPosting.where(slug: "merchandiser-guam-hq")
      ].each do |scope|
        scope.lock.order(:id).each do |record|
          AmbrosReviewContent.correct(record)
          next unless record.changed?

          record.changed.each { |field| changes << "#{record.class.name} id=#{record.id} #{field}" }
          record.save! unless dry_run == "1"
        end
      end
    end
    changes.each { |change| puts "#{dry_run == "1" ? "Would update" : "Updated"} #{change}" }
    puts "#{changes.size} field(s) #{dry_run == "1" ? "would change" : "changed"}"
  end
end
