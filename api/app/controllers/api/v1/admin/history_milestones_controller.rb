module Api
  module V1
    module Admin
      # Timeline order is set only through `reorder` (one request per move); new stops go to the end.
      class HistoryMilestonesController < BaseController
        include ListReordering

        before_action :require_history_access!
        before_action :set_milestone, only: %i[update destroy]
        before_action :reject_malformed_facts!, only: %i[create update]

        def index
          milestones = HistoryMilestone.admin_ordered

          render json: {
            history_milestones: milestones.map { |milestone| serialize_milestone(milestone) }
          }
        end

        def create
          milestone = nil
          ActiveRecord::Base.transaction do
            milestone = HistoryMilestone.new(milestone_params)
            milestone.sort_order = ListReorder.next_position(list: :history_milestones, relation: HistoryMilestone.all,
                                                             column: :sort_order)
            milestone.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "history_milestone.created",
              target_type: "HistoryMilestone",
              target_id: milestone.id,
              metadata: {
                era_slug: milestone.era_slug,
                year_label: milestone.year_label,
                sort_order: milestone.sort_order,
                active: milestone.active,
                map_stop: milestone.map_stop,
                media_id: milestone.media_id,
                photo_media_id: milestone.photo_media_id
              },
              request_id: request.request_id
            )
          end

          render json: { history_milestone: serialize_milestone(milestone) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug_error
        end

        def update
          ActiveRecord::Base.transaction do
            # A stop keeps its era slug for good (links and the seed bundle find it by it), so an
            # update never changes it.
            @milestone.assign_attributes(milestone_params.except(:era_slug))
            changed_fields = @milestone.changed.sort
            @milestone.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "history_milestone.updated",
              target_type: "HistoryMilestone",
              target_id: @milestone.id,
              metadata: {
                updated_fields: changed_fields,
                era_slug: @milestone.era_slug,
                sort_order: @milestone.sort_order,
                active: @milestone.active,
                map_stop: @milestone.map_stop,
                media_id: @milestone.media_id,
                photo_media_id: @milestone.photo_media_id
              },
              request_id: request.request_id
            )
          end

          render json: { history_milestone: serialize_milestone(@milestone) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render_duplicate_slug_error
        end

        def destroy
          deleted_id = @milestone.id
          deleted_slug = @milestone.era_slug
          deleted_year = @milestone.year_label

          ActiveRecord::Base.transaction do
            @milestone.destroy!

            AuditLog.record!(
              actor: current_staff_user,
              action: "history_milestone.deleted",
              target_type: "HistoryMilestone",
              target_id: deleted_id,
              metadata: {
                era_slug: deleted_slug,
                year_label: deleted_year
              },
              request_id: request.request_id
            )
          end

          render json: { deleted: true, id: deleted_id }
        end

        # PATCH /admin/history_milestones/reorder { ids: [...], expected_ids: [...] }
        def reorder
          result = perform_reorder(list: :history_milestones, relation: HistoryMilestone.all, column: :sort_order) do |changed|
            record_reorder_audit!(action: "history_milestone.reordered", target_type: "HistoryMilestone",
                                  target_id: "list", result: changed)
          end
          return unless result

          index
        end

        private

        # `facts` must be a list of strings when sent. Omitting it means "no change" and only an
        # explicit [] clears it; anything else (including null) is a 422, never a silent wipe.
        def reject_malformed_facts!
          source = params[:history_milestone].is_a?(ActionController::Parameters) ? params[:history_milestone] : params
          return unless source.key?(:facts)

          raw = source[:facts]
          return if raw.is_a?(Array) && raw.all? { |fact| fact.is_a?(String) }

          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: "Facts must be a list of short sentences.",
            details: { facts: [ "must be a list of short sentences" ] }
          }, status: :unprocessable_content
        end

        def require_history_access!
          return if current_ability.can?("ambros.history", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to history milestones."
          )
        end

        def set_milestone
          @milestone = HistoryMilestone.includes(:media, :photo_media).find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: {
            error: "not_found",
            code: "history_milestone_not_found",
            message: "History milestone not found."
          }, status: :not_found
        end

        def milestone_params
          source = params[:history_milestone].is_a?(ActionController::Parameters) ? params[:history_milestone] : params
          source.permit(
            :year_label,
            :era_slug,
            :stop_location,
            :title,
            :body,
            :media_id,
            :photo_media_id,
            :active,
            :map_stop,
            :big_number,
            :big_number_caption,
            facts: []
          ).tap do |permitted|
            # An explicit empty list arrives as nil from JSON params; keep it an empty array.
            permitted[:facts] = [] if source.key?(:facts) && permitted[:facts].nil?
          end
        end

        def serialize_milestone(milestone)
          {
            id: milestone.id,
            year_label: milestone.year_label,
            era_slug: milestone.era_slug,
            stop_location: milestone.stop_location,
            title: milestone.title,
            body: milestone.body,
            media_id: milestone.media_id,
            media: milestone.media&.public_payload(for_open_corporate: true),
            photo_media_id: milestone.photo_media_id,
            photo: serialize_admin_photo(milestone.photo_media),
            facts: milestone.facts,
            map_stop: milestone.map_stop,
            big_number: milestone.big_number,
            big_number_caption: milestone.big_number_caption,
            sort_order: milestone.sort_order,
            active: milestone.active,
            created_at: milestone.created_at.iso8601,
            updated_at: milestone.updated_at.iso8601
          }
        end

        def serialize_admin_photo(photo)
          return nil if photo.nil?

          {
            id: photo.id,
            object_key: photo.object_key,
            url: photo.resolved_url,
            alt_text: photo.alt_text,
            open_page_safe: photo.open_page_safe?,
            open_page_refusal_reasons: photo.open_page_refusal_reasons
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
            message: "Another history stop was just saved with the same year and title. Please save again."
          }, status: :unprocessable_content
        end
      end
    end
  end
end
