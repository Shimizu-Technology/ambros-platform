namespace :current do
  desc "Preview the Current Terms contact correction. Set DRY_RUN=0 to apply."
  task review_r5_fixes: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("current:review_r5_fixes")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    SiteSetting.transaction(requires_new: true) do
      setting = SiteSetting.lock(!dry_run).first
      next puts "Skipped SiteSetting (missing)" unless setting

      # Match the whole document after review_r2_content. Never patch a staff paragraph in place.
      previous = [ nil, setting.current_support_phone ].uniq.map do |phone|
        LegalPageDefaults.current_terms(email: MemberSupportContact::DEFAULT_EMAIL, phone: phone)
      end
      corrected = LegalPageDefaults.current_terms(setting.member_support)
      unless previous.include?(setting.current_terms_markdown) && setting.current_terms_markdown != corrected
        next puts "Skipped SiteSetting #{setting.id} current_terms_markdown (edited or already current)"
      end

      unless dry_run
        now = Time.current
        setting.update_columns(current_terms_markdown: corrected, current_terms_updated_at: now, updated_at: now)
      end
      puts "#{dry_run ? "Would update" : "Updated"} SiteSetting #{setting.id} current_terms_markdown"
    end
  end
end
