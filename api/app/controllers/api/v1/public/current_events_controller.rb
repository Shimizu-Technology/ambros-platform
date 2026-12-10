module Api
  module V1
    module Public
      # Current Guam's "This Week on Guam" feed (p2.02). It reads curated_events only: internal
      # curated events plus HåfaPass and HafaGolf events that staff promoted. Polled HåfaPass
      # snapshots are never read here, so a HåfaPass outage or empty feed changes nothing on this
      # list, and an uncurated candidate can't appear. Sample rows are dropped in production by
      # CuratedEvent.publicly_visible.
      class CurrentEventsController < ApplicationController
        LIMIT = 100

        def index
          events = CuratedEvent.publicly_visible
                               .for_site_scope("current")
                               .order(:starts_at, :id)
                               .limit(LIMIT)

          response.headers["Cache-Control"] = "public, max-age=60"
          render json: { events: events.map { |event| serialize(event) } }
        end

        private

        def serialize(event)
          {
            id: event.id,
            slug: event.slug,
            title: event.title,
            starts_at: event.starts_at.iso8601,
            ends_at: event.ends_at&.iso8601,
            timezone: event.timezone,
            venue: event.venue,
            summary: event.summary,
            source_kind: event.source_kind,
            age_gate_21: event.age_gate_21,
            giveaway: event.giveaway,
            is_sample: event.is_sample,
            # Partner links go through the click counter, never straight to the stored URL.
            outbound_path: outbound_path(event)
          }
        end

        def outbound_path(event)
          return nil unless OutboundClicksController.linkable?(event)

          "/api/v1/public/outbound/events/#{event.id}"
        end
      end
    end
  end
end
