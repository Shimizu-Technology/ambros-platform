module Api
  module V1
    module Admin
      # Legal copy and compliance settings (`admin.site_settings`, sensitive): terms, privacy,
      # the applicant privacy notice, the responsible-drinking notice and the copy version.
      class SiteSettingsController < SiteSettingSectionsController
        private

        def permission_key = "admin.site_settings"
        def own_fields = LEGAL_FIELDS
        def foreign_fields = HOMEPAGE_FIELDS
        def response_root = :site_settings
        def audit_action = "site_settings.updated"

        def audit_metadata(changed_fields, previous_copy_version, setting)
          {
            updated_fields: changed_fields,
            age_gate_copy_version_changed: previous_copy_version != setting.age_gate_copy_version,
            previous_age_gate_copy_version: previous_copy_version,
            new_age_gate_copy_version: setting.age_gate_copy_version
          }
        end

        def serialize(setting)
          {
            age_gate_copy_version: setting.age_gate_copy_version,
            age_gate_last_asked_at: age_gate_last_asked_at,
            terms_markdown: setting.terms_markdown,
            privacy_markdown: setting.privacy_markdown,
            applicant_privacy_notice: setting.applicant_privacy_notice,
            responsible_drinking_notice: setting.responsible_drinking_notice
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
