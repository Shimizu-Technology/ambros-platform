namespace :current do
  desc "Check Current preview content. Set DRY_RUN=0 to apply matching corrections."
  task review_r2_content: :environment do
    config = ActiveRecord::Base.connection_db_config
    puts "Database host=#{config.host} database=#{config.database}"
    PlatformMode.refuse_production!("current:review_r2_content")
    mode = ENV.fetch("DRY_RUN", "1")
    abort "Use DRY_RUN=1 or DRY_RUN=0" unless %w[0 1].include?(mode)
    dry_run = mode == "1"

    # The migration froze both previous documents, apart from the configured contact and address.
    require Rails.root.join("db/migrate/20261221120600_refresh_stale_legal_defaults")
    old = RefreshStaleLegalDefaults
    changes = []
    ActiveRecord::Base.transaction(requires_new: true) do
      setting = SiteSetting.lock(!dry_run).first
      if setting
        contact = setting.member_support
        address = HeadquartersMailingAddress.for_rules
        old_terms = [ contact, { email: MemberSupportContact::DEFAULT_EMAIL } ].map do |entry|
          support = LegalPageDefaults.support_paragraph(entry)
          "#{old::TERMS_BODY}\n\n# Contact us\n\n#{support}\n\n#{old::TERMS_CHANGES}"
        end
        old_rules = [ address, HeadquartersMailingAddress::FALLBACK ].map do |mailing_address|
          "#{old::RULES_BEFORE} #{mailing_address}#{old::RULES_AFTER}"
        end
        pages = {
          current_terms_markdown: [ old_terms, LegalPageDefaults.current_terms(contact) ],
          current_official_rules_markdown: [ old_rules, LegalPageDefaults.current_official_rules(address) ]
        }
        # Ignore line endings and trailing spaces only. Keep indentation and internal spacing.
        normalize = ->(text) { text.to_s.gsub(/\r\n?/, "\n").gsub(/[ \t]+$/, "").rstrip }
        attrs = {}
        pages.each do |field, (previous, corrected)|
          stored = normalize.call(setting[field])
          next if stored == normalize.call(corrected)
          unless previous.any? { |candidate| stored == normalize.call(candidate) }
            puts "Skipped SiteSetting #{field} (does not match the previous default)"
            next
          end

          changes << "SiteSetting id=#{setting.id} #{field}"
          attrs[field] = corrected
          attrs[SiteSetting::LEGAL_TEXT_STAMPS.fetch(field)] = Time.current
        end
        setting.update_columns(attrs.merge(updated_at: Time.current)) if attrs.any? && !dry_run
      end

      golf = CuratedEvent.lock(!dry_run).find_by(slug: "current-guam-golf-day", site_scope: "current",
                                                  source_kind: "hafagolf", is_sample: true)
      if golf&.venue == "South golf course, first tee, Yona"
        changes << "CuratedEvent id=#{golf.id} venue"
        golf.update_columns(venue: "Guam", updated_at: Time.current) unless dry_run
      end
    end
    changes.each { |change| puts "#{dry_run ? "Would update" : "Updated"} #{change}" }
    puts "#{changes.size} field(s) #{dry_run ? "would change" : "changed"}"
  end
end
