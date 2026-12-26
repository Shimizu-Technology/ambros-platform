namespace :ambros do
  desc "Check Ambros community photos, portrait descriptions and suppliers. Set DRY_RUN=0 to apply."
  task review_r2b_data: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("ambros:review_r2b_data")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    data = AmbrosReviewData
    scopes = [
      Brand.where(slug: data::SUPPLIERS.keys),
      MediaAsset.where(object_key: data::ALT_TEXT.keys),
      CommunityInitiative.where(slug: data::MISMATCHED_PHOTOS.keys)
    ]
    changes = []
    ActiveRecord::Base.transaction(requires_new: true) do
      scopes.each do |scope|
        scope.order(:id).lock(!dry_run).each do |record|
          fields = data.correct(record)
          label = "#{record.class.name} id=#{record.id}"
          puts "#{label} #{fields.map { |field, status| "#{field}=#{status}" }.join(" ")}" if dry_run
          next unless record.changed?

          record.changed.each { |field| changes << "#{label} #{field}" }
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
