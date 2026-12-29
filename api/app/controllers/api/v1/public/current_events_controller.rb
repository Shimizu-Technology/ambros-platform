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
                               .includes(:media)
                               .order(:starts_at, :id)
                               .limit(LIMIT)

          response.headers["Cache-Control"] = "public, max-age=60"
          render json: { events: events.map { |event| serialize(event) } }
        end

        private

        def serialize(event)
          photo = media_payload(event)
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
            outbound_path: outbound_path(event),
            media: photo,
            image_url: photo&.dig(:url),
            image_alt: photo&.dig(:alt_text),
            no_alcohol_served: event.no_alcohol_served,
            # Lowest all-in ticket price, copied from the HåfaPass listing when staff promoted it.
            price_from_cents: event.price_from_cents
          }
        end

        # The photo staff chose, re-checked against the event's slot rule (a 21+ event may show
        # adult promo imagery; any other event keeps the open rule), so a photo whose rights or
        # flags changed since it was attached stops showing.
        def media_payload(event)
          asset = event.media
          return nil if asset.nil?

          slot = event.age_gate_21? ? "event_21" : "event"
          return nil if MediaSlots.refusal_reasons(asset, slot).any?

          payload = asset.public_payload
          return nil if payload&.dig(:url).blank?

          { url: payload[:url], alt_text: payload[:alt_text] }
        end


        def outbound_path(event)
          return nil unless OutboundClicksController.linkable?(event)

          "/api/v1/public/outbound/events/#{event.id}"
        end
      end
    end
  end
end
