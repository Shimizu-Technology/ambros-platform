namespace :ambros do
  desc "Check Ambros legal copy, leadership, supplier and community facts. Set DRY_RUN=0 to apply."
  task review_r3_facts: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("ambros:review_r3_facts")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    scopes = [
      SiteSetting.all,
      LeadershipProfile.all,
      Brand.where(slug: "angels-ink"),
      CommunityInitiative.where(slug: AmbrosReviewR3Facts::STORIES.keys)
    ]
    changes = []
    ActiveRecord::Base.transaction(requires_new: true) do
      scopes.each do |scope|
        scope.order(:id).lock(!dry_run).each do |record|
          fields = AmbrosReviewR3Facts.correct(record)
          next if fields.empty?

          label = "#{record.class.name} id=#{record.id}"
          puts "#{label} #{fields.map { |field, status| "#{field}=#{status}" }.join(" ")}" if dry_run
          next unless record.changed?

          record.changed.each { |field| changes << "#{label} #{field}" }
          next if dry_run

          now = Time.current
          attrs = record.changed.index_with { |field| record[field] }
          # update_columns bypasses the normal legal text stamps and consent version callback.
          if record.is_a?(SiteSetting)
            record.changed.each { |field| attrs[SiteSetting::LEGAL_TEXT_STAMPS.fetch(field.to_sym)] = now }
            if record.applicant_privacy_notice_changed?
              attrs[:applicant_notice_version] = SiteSetting.next_applicant_notice_version(record.applicant_notice_version, at: now)
            end
          end
          record.update_columns(attrs.merge(updated_at: now))
        end
      end
    end
    changes.each { |change| puts "#{dry_run ? "Would update" : "Updated"} #{change}" }
    puts "#{changes.size} field(s) #{dry_run ? "would change" : "changed"}"
  end
end
