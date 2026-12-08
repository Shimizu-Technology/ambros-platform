module Api
  module V1
    module Admin
      class CuratedEventsController < BaseController
        before_action :require_events_access!
        before_action :set_curated_event, only: %i[update destroy]

        def index
          events = CuratedEvent.includes(:branch, :media).order(:starts_at, :id)
          branches = Branch.where(active: true).order(:id)
          render json: {
            curated_events: events.map { |event| serialize_event(event) },
            branches: branches.map do |branch|
              {
                id: branch.id,
                slug: branch.slug,
                name: branch.name,
                territory_code: branch.territory_code,
                timezone: branch.timezone
              }
            end
          }
        end

        def create
          event = nil
          ActiveRecord::Base.transaction do
            event = CuratedEvent.create!(curated_event_params)

            AuditLog.record!(
              actor: current_staff_user,
              action: "curated_event.created",
              target_type: "CuratedEvent",
              target_id: event.id,
              metadata: {
                slug: event.slug,
                site_scope: event.site_scope,
                source_kind: event.source_kind,
                age_gate_21: event.age_gate_21,
                is_sample: event.is_sample,
                active: event.active
              },
              request_id: request.request_id
            )
          end

          render json: { curated_event: serialize_event(event) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A curated event with that slug already exists."
          }, status: :unprocessable_content
        end

        def update
          ActiveRecord::Base.transaction do
            @curated_event.assign_attributes(curated_event_params)
            changed_fields = @curated_event.changed.sort
            @curated_event.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "curated_event.updated",
              target_type: "CuratedEvent",
              target_id: @curated_event.id,
              metadata: {
                slug: @curated_event.slug,
                updated_fields: changed_fields,
                age_gate_21: @curated_event.age_gate_21,
                active: @curated_event.active
              },
              request_id: request.request_id
            )
          end

          render json: { curated_event: serialize_event(@curated_event) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        rescue ActiveRecord::RecordNotUnique
          render json: {
            error: "validation_failed",
            code: "duplicate_record",
            message: "A curated event with that slug already exists."
          }, status: :unprocessable_content
        end

        def destroy
          deleted_id = @curated_event.id
          deleted_slug = @curated_event.slug

          ActiveRecord::Base.transaction do
            @curated_event.destroy!

            AuditLog.record!(
              actor: current_staff_user,
              action: "curated_event.deleted",
              target_type: "CuratedEvent",
              target_id: deleted_id,
              metadata: { slug: deleted_slug },
              request_id: request.request_id
            )
          end

          render json: { deleted: true, id: deleted_id }
        end

        private

        def require_events_access!
          return if current_ability.manage_events?

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_role",
            message: "Super Admin or Marketing access is required to manage curated events."
          )
        end

        def set_curated_event
          @curated_event = CuratedEvent.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render json: {
            error: "not_found",
            code: "curated_event_not_found",
            message: "Curated event not found."
          }, status: :not_found
        end

        def curated_event_params
          source = params[:curated_event].is_a?(ActionController::Parameters) ? params[:curated_event] : params
          source.permit(
            :slug,
            :title,
            :site_scope,
            :timezone,
            :starts_at,
            :ends_at,
            :venue,
            :summary,
            :rules_pdf_url,
            :partner_link_url,
            :source_kind,
            :age_gate_21,
            :branch_id,
            :media_id,
            :is_sample,
            :active
          )
        end

        def serialize_event(event)
          {
            id: event.id,
            slug: event.slug,
            title: event.title,
            site_scope: event.site_scope,
            timezone: event.timezone,
            starts_at: event.starts_at.iso8601,
            ends_at: event.ends_at&.iso8601,
            venue: event.venue,
            summary: event.summary,
            rules_pdf_url: event.rules_pdf_url,
            partner_link_url: event.partner_link_url,
            source_kind: event.source_kind,
            age_gate_21: event.age_gate_21,
            branch_id: event.branch_id,
            branch_name: event.branch&.name,
            media_id: event.media_id,
            is_sample: event.is_sample,
            active: event.active,
            created_at: event.created_at.iso8601,
            updated_at: event.updated_at.iso8601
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
