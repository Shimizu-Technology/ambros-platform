module Api
  module V1
    module Admin
      # Curated events are split by site (spec §3a): `ambros.events` covers site_scope ambros,
      # `current.events` covers current, and a `both` event can be viewed with either but changed
      # only with manage on both. An update needs manage for the stored scope (read under a row
      # lock) and for the requested scope, so nobody moves an event onto, or off, a site they
      # don't manage.
      class CuratedEventsController < BaseController
        SCOPE_PERMISSIONS = {
          "ambros" => %w[ambros.events],
          "current" => %w[current.events],
          "both" => %w[ambros.events current.events]
        }.freeze

        class EventScopeForbidden < StandardError; end
        class InvalidSiteScope < StandardError; end

        before_action :require_events_access!
        before_action :set_curated_event, only: %i[update destroy]

        def index
          events = CuratedEvent.includes(:branch, :media).where(site_scope: viewable_site_scopes).order(:starts_at, :id).to_a
          @public_event_ids = PublicVisibility.event_ids(events.map(&:id))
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
          event = CuratedEvent.new(curated_event_params)
          ensure_scope_manageable!(event.site_scope)

          ActiveRecord::Base.transaction do
            event.save!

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
        rescue EventScopeForbidden
          render_event_scope_forbidden
        rescue InvalidSiteScope
          render_invalid_site_scope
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
            @curated_event.lock!
            ensure_scope_manageable!(@curated_event.site_scope)
            @curated_event.assign_attributes(curated_event_params)
            ensure_scope_manageable!(@curated_event.site_scope)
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
        rescue EventScopeForbidden
          render_event_scope_forbidden
        rescue InvalidSiteScope
          render_invalid_site_scope
        rescue ActiveRecord::RecordNotFound
          render_event_not_found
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
            @curated_event.lock!
            ensure_scope_manageable!(@curated_event.site_scope)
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
        rescue EventScopeForbidden
          render_event_scope_forbidden
        rescue InvalidSiteScope
          render_invalid_site_scope
        rescue ActiveRecord::RecordNotFound
          render_event_not_found
        end

        private

        def require_events_access!
          return if SCOPE_PERMISSIONS["both"].any? { |key| current_ability.can?(key, required_level) }

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You don't have access to curated events."
          )
        end

        # A `both` event is visible with either event permission.
        def viewable_site_scopes
          ambros = current_ability.can?("ambros.events", :view)
          current = current_ability.can?("current.events", :view)
          scopes = []
          scopes << "ambros" if ambros
          scopes << "current" if current
          scopes << "both" if ambros || current
          scopes
        end

        # The scope is normalized exactly as the model normalizes it before saving, then needs
        # manage on every permission it covers. Anything outside CuratedEvent::SITE_SCOPES after
        # normalizing is a 422 here, so the check never falls through.
        def ensure_scope_manageable!(site_scope)
          normalized = CuratedEvent.normalize_site_scope(site_scope)
          raise InvalidSiteScope unless CuratedEvent::SITE_SCOPES.include?(normalized)

          keys = SCOPE_PERMISSIONS.fetch(normalized)
          return if keys.all? { |key| current_ability.can?(key, :manage) }

          raise EventScopeForbidden
        end

        def render_event_scope_forbidden
          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "event_scope_forbidden",
            message: "You can only add, change or remove events on a site you manage."
          )
        end

        def render_invalid_site_scope
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: "Site scope must be one of: #{CuratedEvent::SITE_SCOPES.join(', ')}.",
            details: { site_scope: [ "is not included in the list" ] }
          }, status: :unprocessable_content
        end

        def render_event_not_found
          render json: {
            error: "not_found",
            code: "curated_event_not_found",
            message: "Curated event not found."
          }, status: :not_found
        end

        def set_curated_event
          @curated_event = CuratedEvent.find(params[:id])
        rescue ActiveRecord::RecordNotFound
          render_event_not_found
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
            :no_alcohol_served,
            :branch_id,
            :media_id,
            :is_sample,
            :active,
            :giveaway
          )
        end

        def serialize_event(event)
          public_ids = @public_event_ids || PublicVisibility.event_ids([ event.id ])
          {
            id: event.id,
            # Where "See it on the website" may point: Ambros's event page, Current's Events list.
            public_on: { ambros: public_ids[:ambros].include?(event.id), current: public_ids[:current].include?(event.id) },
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
            no_alcohol_served: event.no_alcohol_served,
            branch_id: event.branch_id,
            branch_name: event.branch&.name,
            media_id: event.media_id,
            # The list thumbnail: the chosen photo's small size, or null.
            media: event.media&.list_thumb_payload,
            is_sample: event.is_sample,
            active: event.active,
            giveaway: event.giveaway,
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
