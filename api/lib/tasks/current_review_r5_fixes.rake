namespace :current do
  desc "Preview the Current Terms contact correction. Set DRY_RUN=0 to apply."
  task review_r5_fixes: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("current:review_r5_fixes")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    require Rails.root.join("db/migrate/20261221120600_refresh_stale_legal_defaults")
    old = RefreshStaleLegalDefaults
    SiteSetting.transaction(requires_new: true) do
      setting = SiteSetting.lock(!dry_run).first
      next puts "Skipped SiteSetting (missing)" unless setting

      # Recognize both shipped templates, whether or not review_r2_content ran first.
      # Replace only the contact in an exact full-document match.
      stored = setting.current_terms_markdown
      replacement = LegalPageDefaults.support_paragraph(setting.member_support)
      corrected = [ nil, setting.current_support_phone ].uniq.filter_map do |phone|
        contact = { email: MemberSupportContact::DEFAULT_EMAIL, phone: phone }
        paragraph = LegalPageDefaults.support_paragraph(contact)
        original = "#{old::TERMS_BODY}\n\n# Contact us\n\n#{paragraph}\n\n#{old::TERMS_CHANGES}"
        next unless stored == original || stored == LegalPageDefaults.current_terms(contact)

        stored.sub(paragraph) { replacement }
      end.first
      unless corrected && corrected != stored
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
