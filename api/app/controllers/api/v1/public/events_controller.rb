module Api
  module V1
    module Public
      class EventsController < ApplicationController
        def index
          events = CuratedEvent.publicly_visible.includes(:branch, :media)
          if params[:site_scope].present? && CuratedEvent::SITE_SCOPES.include?(params[:site_scope].to_s)
            events = events.for_site_scope(params[:site_scope])
          end
          events = events.order(:starts_at, :id)

          render json: {
            events: events.map { |event| serialize_event_list_item(event) }
          }
        end

        def show
          event = CuratedEvent.publicly_visible.includes(:branch, :media).find_by(slug: params[:slug].to_s.strip.downcase)
          if event.nil?
            render json: {
              error: "not_found",
              code: "event_not_found",
              message: "Event not found."
            }, status: :not_found
            return
          end

          render json: {
            event: serialize_event_detail(event),
            og: event.og_metadata
          }
        end

        private

        def serialize_event_list_item(event)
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
            source_kind: event.source_kind,
            age_gate_21: event.age_gate_21,
            is_sample: event.is_sample,
            branch: serialize_branch(event.branch),
            # Omit media URLs for 21+ events in open list views so alcohol imagery never leaks before verification
            media: event.age_gate_21? ? nil : event.media&.public_payload(for_open_corporate: true),
            updated_at: event.updated_at.iso8601
          }
        end

        def serialize_event_detail(event)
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
            is_sample: event.is_sample,
            branch: serialize_branch(event.branch),
            media: event.media&.public_payload(for_open_corporate: !event.age_gate_21?),
            updated_at: event.updated_at.iso8601
          }
        end

        def serialize_branch(branch)
          return nil unless branch

          {
            id: branch.id,
            slug: branch.slug,
            name: branch.name,
            territory_code: branch.territory_code,
            timezone: branch.timezone
          }
        end
      end
    end
  end
end
