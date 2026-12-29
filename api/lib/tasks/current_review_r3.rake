namespace :current do
  desc "Check Current pickup and catalog text. Set DRY_RUN=0 to apply matching corrections."
  task review_r3_content: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("current:review_r3_content")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    stores = PreviewDemoRefresh::REAL_PICKUP_STORES.index_by { |store| store.fetch(:slug) }
    hat = SampleRewardCatalog::ITEMS.find { |item| item[:slug] == "bud-winter-hat" }
    corrections = [
      [ PickupStore, "agat-kimchee-store", false, :village, [ "Agat" ], stores.fetch("agat-kimchee-store").fetch(:village) ],
      [ PickupStore, "ncs-market", false, :address, [ "Y-Sensong Rd, Astumbo, Guam" ], stores.fetch("ncs-market").fetch(:address) ],
      [ RewardItem, "bud-winter-hat", true, :image_alt,
        [ "Budweiser knit winter hat", "Cream and red Budweiser snapback" ], hat.fetch(:image_alt) ]
    ]
    changes = []
    ActiveRecord::Base.transaction(requires_new: true) do
      corrections.each do |model, slug, sample, field, old_values, corrected|
        record = model.lock(!dry_run).find_by(slug: slug, is_sample: sample)
        next if record && record[field] == corrected
        unless record && old_values.include?(record[field])
          puts "Skipped #{model.name} #{slug} #{field} (missing or edited)"
          next
        end

        changes << "#{model.name} id=#{record.id} #{field}"
        record.update_columns(field => corrected, updated_at: Time.current) unless dry_run
      end
    end
    changes.each { |change| puts "#{dry_run ? "Would update" : "Updated"} #{change}" }
    puts "#{changes.size} field(s) #{dry_run ? "would change" : "changed"}"
  end
end
