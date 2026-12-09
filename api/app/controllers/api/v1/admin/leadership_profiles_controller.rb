module Api
  module V1
    module Admin
      # "Leadership today" (spec §2 item 4a, §3 `leadership_profiles`): marketing and
      # super_admin only. Photos must pass MediaAsset#open_page_safe? (422 otherwise).
      class LeadershipProfilesController < BaseController
        before_action :require_leadership_access!
        before_action :set_profile, only: %i[update destroy]

        def index
          profiles = LeadershipProfile.includes(:photo_media).ordered
          render json: { leadership_profiles: profiles.map { |profile| serialize_profile(profile) } }
        end

        def create
          profile = nil
          ActiveRecord::Base.transaction do
            profile = LeadershipProfile.create!(profile_params)
            record_audit!("leadership_profile.created", profile)
          end

          render json: { leadership_profile: serialize_profile(profile) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug_error
        end

        def update
          ActiveRecord::Base.transaction do
            @profile.assign_attributes(profile_params)
            changed_fields = @profile.changed.sort
            @profile.save!
            record_audit!("leadership_profile.updated", @profile, updated_fields: changed_fields)
          end

          render json: { leadership_profile: serialize_profile(@profile) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug_error
        end

        def destroy
          deleted_id = @profile.id
          ActiveRecord::Base.transaction do
            @profile.destroy!
            record_audit!("leadership_profile.deleted", @profile)
          end

          render json: { deleted: true, id: deleted_id }
        end

        private

        def require_leadership_access!
          return if current_ability.manage_leadership_profiles?

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_role",
            message: "Super Admin or Marketing access is required to manage leadership profiles."
          )
        end

        def set_profile
          @profile = LeadershipProfile.includes(:photo_media).find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: {
            error: "not_found",
            code: "leadership_profile_not_found",
            message: "Leadership profile not found."
          }, status: :not_found
        end

        def profile_params
          source = params[:leadership_profile].is_a?(ActionController::Parameters) ? params[:leadership_profile] : params
          source.permit(:slug, :name, :title, :generation_label, :photo_media_id, :position, :active)
        end

        # Names stay out of the audit log (non-PII metadata only).
        def record_audit!(action, profile, updated_fields: nil)
          metadata = { slug: profile.slug, position: profile.position, active: profile.active, photo_media_id: profile.photo_media_id }
          metadata[:updated_fields] = updated_fields if updated_fields
          AuditLog.record!(
            actor: current_staff_user,
            action: action,
            target_type: "LeadershipProfile",
            target_id: profile.id,
            metadata: metadata,
            request_id: request.request_id
          )
        end

        def serialize_profile(profile)
          photo = profile.photo_media
          {
            id: profile.id,
            slug: profile.slug,
            name: profile.name,
            title: profile.title,
            generation_label: profile.generation_label,
            photo_media_id: profile.photo_media_id,
            photo: photo && {
              id: photo.id,
              object_key: photo.object_key,
              url: photo.resolved_url,
              alt_text: photo.alt_text,
              open_page_safe: photo.open_page_safe?,
              open_page_refusal_reasons: photo.open_page_refusal_reasons
            },
            position: profile.position,
            active: profile.active,
            created_at: profile.created_at.iso8601,
            updated_at: profile.updated_at.iso8601
          }
        end

        def render_validation_error(record)
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: record.errors.full_messages.to_sentence,
            details: record.errors.messages
          }, status: :unprocessable_content
        end

        def render_duplicate_slug_error
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A leadership profile with that slug already exists."
          }, status: :unprocessable_content
        end
      end
    end
  end
end
