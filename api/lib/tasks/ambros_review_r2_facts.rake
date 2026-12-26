namespace :ambros do
  desc "Check Ambros preview facts. Set DRY_RUN=0 to apply matching corrections."
  task review_r2_facts: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("ambros:review_r2_facts")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    facts = AmbrosReviewFacts
    markets = facts::MARKET_DESCRIPTIONS.keys + [ facts::LEGACY_MAJURO, "fsm-kosrae" ]
    scopes = [
      ServiceMarket.where(slug: markets),
      JobPosting.where(slug: facts::MARKETING_JOB),
      CommunityInitiative.where(slug: facts::SUPPORT),
      MediaAsset.where("object_key LIKE ?", "poc-v1/ambros-%")
    ]
    changes = []
    ActiveRecord::Base.transaction(requires_new: true) do
      redirect = facts.majuro_redirect(lock: !dry_run)
      brands = Brand.where(slug: facts::SUPPLIERS.keys)
      redirect.each_key { |id| brands = brands.or(Brand.for_service_market(id)) }
      scopes.unshift(brands)
      scopes.each do |scope|
        scope = scope.lock unless dry_run
        scope.order(:id).each do |record|
          fields = facts.correct(record, market_redirect: redirect)
          next if fields.empty?

          label = "#{record.class.name} id=#{record.id}"
          puts "#{label} #{fields.map { |field, status| "#{field}=#{status}" }.join(" ")}" if dry_run
          next unless record.changed?

          record.changed.each { |field| changes << "#{label} #{field}" }
          next if dry_run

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
