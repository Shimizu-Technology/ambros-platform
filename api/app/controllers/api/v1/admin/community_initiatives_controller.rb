module Api
  module V1
    module Admin
      # Order is set only through `reorder` (one request per move); new initiatives go to the end.
      class CommunityInitiativesController < BaseController
        include ListReordering

        before_action :require_events_access!
        before_action :set_community_initiative, only: %i[update destroy]

        def index
          initiatives = CommunityInitiative.includes(:media).order(:sort_order, :id)
          render json: {
            community_initiatives: initiatives.map { |initiative| serialize_initiative(initiative) }
          }
        end

        def create
          initiative = nil
          ActiveRecord::Base.transaction do
            initiative = CommunityInitiative.new(community_initiative_params)
            initiative.sort_order = ListReorder.next_position(list: :community_initiatives,
                                                              relation: CommunityInitiative.all, column: :sort_order)
            initiative.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "community_initiative.created",
              target_type: "CommunityInitiative",
              target_id: initiative.id,
              metadata: {
                slug: initiative.slug,
                active: initiative.active,
                sort_order: initiative.sort_order,
                media_id: initiative.media_id
              },
              request_id: request.request_id
            )
          end

          render json: { community_initiative: serialize_initiative(initiative) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A community initiative with that slug already exists."
          }, status: :unprocessable_content
        end

        def update
          ActiveRecord::Base.transaction do
            @community_initiative.assign_attributes(community_initiative_params)
            changed_fields = @community_initiative.changed.sort
            @community_initiative.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "community_initiative.updated",
              target_type: "CommunityInitiative",
              target_id: @community_initiative.id,
              metadata: {
                slug: @community_initiative.slug,
                updated_fields: changed_fields,
                active: @community_initiative.active
              },
              request_id: request.request_id
            )
          end

          render json: { community_initiative: serialize_initiative(@community_initiative) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A community initiative with that slug already exists."
          }, status: :unprocessable_content
        end

        def destroy
          deleted_id = @community_initiative.id
          deleted_slug = @community_initiative.slug

          ActiveRecord::Base.transaction do
            @community_initiative.destroy!

            AuditLog.record!(
              actor: current_staff_user,
              action: "community_initiative.deleted",
              target_type: "CommunityInitiative",
              target_id: deleted_id,
              metadata: { slug: deleted_slug },
              request_id: request.request_id
            )
          end

          render json: { deleted: true, id: deleted_id }
        end

        # PATCH /admin/community_initiatives/reorder { ids: [...], expected_ids: [...] }
        def reorder
          result = perform_reorder(list: :community_initiatives, relation: CommunityInitiative.all, column: :sort_order) do |changed|
            record_reorder_audit!(action: "community_initiative.reordered", target_type: "CommunityInitiative",
                                  target_id: "list", result: changed)
          end
          return unless result

          index
        end

        private

        def require_events_access!
          return if current_ability.can?("ambros.community", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to community initiatives."
          )
        end

        def set_community_initiative
          @community_initiative = CommunityInitiative.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: {
            error: "not_found",
            code: "community_initiative_not_found",
            message: "Community initiative not found."
          }, status: :not_found
        end

        def community_initiative_params
          source = params[:community_initiative].is_a?(ActionController::Parameters) ? params[:community_initiative] : params
          source.permit(:slug, :title, :metric_highlight, :body, :media_id, :active)
        end

        def serialize_initiative(initiative)
          {
            id: initiative.id,
            slug: initiative.slug,
            title: initiative.title,
            metric_highlight: initiative.metric_highlight,
            body: initiative.body,
            media_id: initiative.media_id,
            # The list thumbnail: the chosen photo's small size, or null.
            media: initiative.media&.list_thumb_payload,
            sort_order: initiative.sort_order,
            active: initiative.active,
            created_at: initiative.created_at.iso8601,
            updated_at: initiative.updated_at.iso8601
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
      end
    end
  end
end
