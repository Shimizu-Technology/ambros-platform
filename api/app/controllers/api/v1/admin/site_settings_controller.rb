module Api
  module V1
    module Admin
      # Legal copy and compliance settings (`admin.site_settings`, sensitive): the Ambros terms and
      # privacy, the applicant privacy notice, Current Guam's terms, privacy and official rules,
      # the responsible-drinking notice and the copy version, each text with its "Last updated".
      class SiteSettingsController < SiteSettingSectionsController
        private

        def permission_key = "admin.site_settings"
        def own_fields = LEGAL_FIELDS
        def foreign_fields = HOMEPAGE_FIELDS + REWARDS_FIELDS
        def response_root = :site_settings
        def audit_action = "site_settings.updated"

        def audit_metadata(changed_fields, previous_copy_version, setting)
          metadata = {
            updated_fields: changed_fields,
            age_gate_copy_version_changed: previous_copy_version != setting.age_gate_copy_version,
            previous_age_gate_copy_version: previous_copy_version,
            new_age_gate_copy_version: setting.age_gate_copy_version
          }
          # The applicant notice got a new version on this save (SiteSetting bumps it).
          if setting.applicant_notice_version_previously_changed?
            previous, current = setting.applicant_notice_version_previous_change
            metadata.merge!(previous_applicant_notice_version: previous, new_applicant_notice_version: current)
          end
          metadata
        end

        def serialize(setting)
          {
            age_gate_copy_version: setting.age_gate_copy_version,
            age_gate_last_asked_at: age_gate_last_asked_at,
            terms_markdown: setting.terms_markdown,
            privacy_markdown: setting.privacy_markdown,
            applicant_privacy_notice: setting.applicant_privacy_notice,
            applicant_notice_version: setting.applicant_notice_version,
            eeo_statement: setting.eeo_statement,
            accommodation_contact: setting.accommodation_contact,
            # What applicants see while the contact is empty (the headquarters phone).
            accommodation_contact_line: setting.accommodation_contact_line,
            current_terms_markdown: setting.current_terms_markdown,
            current_privacy_markdown: setting.current_privacy_markdown,
            current_official_rules_markdown: setting.current_official_rules_markdown,
            # Current Guam's member support contact, as saved (null = not set), and what members
            # see (the island's public inbox while the email is empty).
            current_support_email: setting.current_support_email,
            current_support_phone: setting.current_support_phone,
            current_support_label: setting.current_support_label,
            member_support: setting.member_support,
            responsible_drinking_notice: setting.responsible_drinking_notice,
            **SiteSetting::LEGAL_TEXT_STAMPS.values.to_h { |stamp| [ stamp, setting.public_send(stamp)&.iso8601 ] }
          }.merge(common_fields(setting))
        end

        # When an Owner last asked visitors to confirm their age again: the newest audit entry
        # that changed the copy version (the audit log is append-only, so this can't drift).
        def age_gate_last_asked_at
          AuditLog
            .where(action: audit_action, target_type: "SiteSetting")
            .where("metadata_json @> ?", { age_gate_copy_version_changed: true }.to_json)
            .maximum(:created_at)
            &.iso8601
        end
      end
    end
  end
end
