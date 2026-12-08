module Api
  module V1
    module Admin
      class SiteSettingsController < BaseController
        before_action :require_super_admin!

        def show
          setting = SiteSetting.current
          render json: { site_settings: serialize_site_settings(setting) }
        end

        def update
          setting = SiteSetting.current
          previous_copy_version = setting.age_gate_copy_version

          ActiveRecord::Base.transaction do
            setting.assign_attributes(site_settings_params)
            setting.updated_by_staff_user_id = current_staff_user.id
            changed_fields = setting.changed.reject { |f| f == "updated_by_staff_user_id" }.sort
            setting.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "site_settings.updated",
              target_type: "SiteSetting",
              target_id: setting.id,
              metadata: {
                updated_fields: changed_fields,
                age_gate_copy_version_changed: previous_copy_version != setting.age_gate_copy_version,
                previous_age_gate_copy_version: previous_copy_version,
                new_age_gate_copy_version: setting.age_gate_copy_version
              },
              request_id: request.request_id
            )
          end

          setting.reload
          render json: { site_settings: serialize_site_settings(setting) }
        rescue ActiveRecord::RecordInvalid => e
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: e.record.errors.full_messages.to_sentence,
            details: e.record.errors.messages
          }, status: :unprocessable_content
        end

        private

        def site_settings_params
          source = params[:site_settings].is_a?(ActionController::Parameters) ? params[:site_settings] : params
          source.permit(
            :age_gate_copy_version,
            :hero_eyebrow,
            :hero_headline,
            :hero_subheadline,
            :hero_then_label,
            :hero_now_label,
            :hero_then_media_id,
            :hero_now_media_id,
            :responsible_drinking_notice,
            :current_guam_bridge_copy,
            :terms_markdown,
            :privacy_markdown,
            :applicant_privacy_notice,
            :footer_greeting
          )
        end

        def serialize_site_settings(setting)
          {
            id: setting.id,
            age_gate_copy_version: setting.age_gate_copy_version,
            hero_eyebrow: setting.hero_eyebrow,
            hero_headline: setting.hero_headline,
            hero_subheadline: setting.hero_subheadline,
            hero_then_label: setting.hero_then_label,
            hero_now_label: setting.hero_now_label,
            hero_then_media_id: setting.hero_then_media_id,
            hero_now_media_id: setting.hero_now_media_id,
            hero_then_media: setting.hero_then_media ? serialize_media_ref(setting.hero_then_media) : nil,
            hero_now_media: setting.hero_now_media ? serialize_media_ref(setting.hero_now_media) : nil,
            responsible_drinking_notice: setting.responsible_drinking_notice,
            current_guam_bridge_copy: setting.current_guam_bridge_copy,
            terms_markdown: setting.terms_markdown,
            privacy_markdown: setting.privacy_markdown,
            applicant_privacy_notice: setting.applicant_privacy_notice,
            footer_greeting: setting.footer_greeting,
            updated_by_staff_user_id: setting.updated_by_staff_user_id,
            created_at: setting.created_at.iso8601,
            updated_at: setting.updated_at.iso8601
          }
        end

        def serialize_media_ref(asset)
          {
            id: asset.id,
            object_key: asset.object_key,
            url: asset.resolved_url,
            alt_text: asset.alt_text,
            license_status: asset.license_status,
            usage_scope: asset.usage_scope,
            depicts_alcohol_or_tobacco: asset.depicts_alcohol_or_tobacco,
            needs_supplier_clearance: asset.needs_supplier_clearance,
            serveable_in_current_mode: asset.serveable_in_current_mode?
          }
        end
      end
    end
  end
end
