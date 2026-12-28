namespace :current do
  desc "Check preview hat photos after the new assets are staged. Set DRY_RUN=0 to apply."
  task review_r4_shop: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("current:review_r4_shop")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    changes = []
    ActiveRecord::Base.transaction(requires_new: true) do
      %w[bl-nfl-hat bud-corduroy-hat].each do |slug|
        item = RewardItem.lock(!dry_run).find_by(slug: slug, is_sample: true)
        path = SampleRewardCatalog::ITEMS.find { |entry| entry[:slug] == slug }.fetch(:image_path)
        next if item&.image_path == path
        unless item && item.media_id.nil? && item.image_path == "merch/#{slug}.webp"
          puts "Skipped #{slug} (missing or edited)"
          next
        end

        changes << "RewardItem id=#{item.id} image_path -> #{path}"
        item.update_columns(image_path: path, updated_at: Time.current) unless dry_run
      end
    end
    changes.each { |change| puts "#{dry_run ? "Would update" : "Updated"} #{change}" }
    puts "#{changes.size} field(s) #{dry_run ? "would change" : "changed"}"
  end
end
