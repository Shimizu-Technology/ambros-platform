module Api
  module V1
    module Admin
      # Click counts for Current Guam partner event links (p2.02), per curated event. Needs
      # `current.events` view. Counts only; the click rows hold nothing personal anyway.
      class OutboundClicksController < BaseController
        before_action :require_view!

        def index
          events = CuratedEvent.for_site_scope("current")
                               .where(source_kind: CuratedEvent::PARTNER_SOURCE_KINDS)
                               .order(:starts_at, :id)
                               .to_a
          clicks = OutboundClick.where(target_type: "CuratedEvent", target_id: events.map(&:id))
          totals = clicks.group(:target_id).count
          recent = clicks.where(clicked_at: 7.days.ago..).group(:target_id).count
          last = clicks.group(:target_id).maximum(:clicked_at)

          render json: {
            outbound_clicks: events.map do |event|
              {
                curated_event_id: event.id,
                title: event.title,
                slug: event.slug,
                source_kind: event.source_kind,
                starts_at: event.starts_at.iso8601,
                active: event.active,
                is_sample: event.is_sample,
                destination_url: event.partner_link_url,
                clicks_total: totals.fetch(event.id, 0),
                clicks_last_7_days: recent.fetch(event.id, 0),
                last_clicked_at: last[event.id]&.iso8601
              }
            end
          }
        end

        private

        def require_view!
          return if current_ability.can?("current.events", :view)

          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission",
                                        message: "You don't have access to Current Guam events.")
        end
      end
    end
  end
end
