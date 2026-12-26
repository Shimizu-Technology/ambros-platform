namespace :ambros do
  desc "Check Ambros preview content. Set DRY_RUN=0 to apply matching corrections."
  task review_r1_content: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("ambros:review_r1_content")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    targets = {
      SiteSetting => [ :singleton_guard, [ true ] ],
      Branch => [ :slug, AmbrosReviewContent::BRANCH_ZONES.keys ],
      Brand => [ :slug, AmbrosReviewContent::LOGO_BATCH ],
      HistoryMilestone => [ :era_slug, AmbrosReviewContent::HISTORY.keys ],
      ContactDesk => [ :slug, %w[guam-paper-cleaning-hygiene] ],
      CommunityInitiative => [ :slug, %w[irecycle-guam veteran-island-community-support] ],
      ApplicationFormTemplate => [ :slug, %w[default-standard-application] ],
      JobPosting => [ :slug, %w[merchandiser-guam-hq] ]
    }
    changes = []
    ActiveRecord::Base.transaction(requires_new: true) do
      targets.each do |model, (key, slugs)|
        scope = model.where(key => slugs).order(:id)
        scope = scope.lock unless dry_run
        records = scope.index_by(&key)
        slugs.each do |slug|
          record = records[slug]
          fields = record ? AmbrosReviewContent.correct(record) : {}
          if dry_run
            status = %w[mismatch matched already-corrected].find { |state| fields.value?(state) } || "mismatch"
            detail = record ? fields.map { |field, state| "#{field}=#{state}" }.join(" ") : "missing"
            puts "#{model.name} #{model == SiteSetting ? 'site-settings' : slug} #{status} (#{detail})"
          end
          next unless record&.changed?

          record.changed.each { |field| changes << "#{record.class.name} id=#{record.id} #{field}" }
          next if dry_run

          # Write only the corrected columns. A full save would re-normalize unrelated question
          # keys, re-run checks these fixed values can't affect (one failure would roll back the
          # whole run) and fire save hooks such as the Netlify rebuild.
          attrs = record.changed.index_with { |field| record[field] }
          attrs["updated_at"] = Time.current if record.has_attribute?(:updated_at)
          record.update_columns(attrs)
        end
      end
    end
    changes.each { |change| puts "#{dry_run ? "Would update" : "Updated"} #{change}" }
    puts "#{changes.size} field(s) #{dry_run ? "would change" : "changed"}"
  end
end
