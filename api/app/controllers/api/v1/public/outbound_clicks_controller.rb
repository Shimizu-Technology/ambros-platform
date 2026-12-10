module Api
  module V1
    module Public
      # Counts a tap on a HåfaPass or HafaGolf event link, then redirects to that event's stored
      # partner_link_url (p2.02). The only input is the curated event id: the destination always
      # comes from the database and is checked against the partner host again here, so this can
      # never be used as an open redirect. Nothing personal is stored (see OutboundClick).
      class OutboundClicksController < ApplicationController
        def self.linkable?(event)
          CuratedEvent::PARTNER_SOURCE_KINDS.include?(event.source_kind) && event.partner_link_url.present? && event.valid_partner_destination?
        end

        def show
          response.headers["Cache-Control"] = "no-store"
          response.headers["X-Robots-Tag"] = "noindex, nofollow"

          id = StaffAbility.strict_id(params[:id])
          event = id && CuratedEvent.publicly_visible(include_past: true).for_site_scope("current").find_by(id: id)
          return render_not_found if event.nil? || !self.class.linkable?(event)

          record_click(event)
          redirect_to event.partner_link_url, allow_other_host: true, status: :found
        end

        private

        def record_click(event)
          now = Time.current
          OutboundClick.create!(
            target_type: "CuratedEvent",
            target_id: event.id,
            destination_url: event.partner_link_url,
            clicked_at: now,
            anonymized_bucket: OutboundClick.bucket_for(at: now, user_agent: request.user_agent)
          )
        rescue ActiveRecord::ActiveRecordError => e
          # A failed count never blocks the visitor's trip to the ticket page.
          Rails.logger.warn("[outbound_clicks] not recorded: #{e.class}")
        end

        def render_not_found
          render json: { error: "not_found", code: "event_link_not_found", message: "This event link isn't available." },
                 status: :not_found
        end
      end
    end
  end
end
