module Api
  module V1
    module Admin
      # "Leadership today" (spec §2 item 4a, §3 `leadership_profiles`): `ambros.leadership`.
      # Photos must pass MediaAsset#open_page_safe? (422 otherwise). Order is set only through
      # `reorder` (one request per move); new leaders go to the end.
      class LeadershipProfilesController < BaseController
        include ListReordering

        before_action :require_leadership_access!
        before_action :set_profile, only: %i[update destroy]

        def index
          profiles = LeadershipProfile.includes(:photo_media).ordered
          render json: { leadership_profiles: profiles.map { |profile| serialize_profile(profile) } }
        end

        def create
          profile = nil
          ActiveRecord::Base.transaction do
            profile = LeadershipProfile.new(profile_params)
            profile.position = ListReorder.next_position(list: :leadership_profiles, relation: LeadershipProfile.all,
                                                         column: :position)
            profile.save!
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

        # PATCH /admin/leadership_profiles/reorder { ids: [...], expected_ids: [...] }
        def reorder
          result = perform_reorder(list: :leadership_profiles, relation: LeadershipProfile.all, column: :position) do |changed|
            record_reorder_audit!(action: "leadership_profile.reordered", target_type: "LeadershipProfile",
                                  target_id: "list", result: changed)
          end
          return unless result

          index
        end

        private

        def require_leadership_access!
          return if current_ability.can?("ambros.leadership", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to leadership profiles."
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
          source.permit(:slug, :name, :title, :generation_label, :photo_media_id, :active)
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
