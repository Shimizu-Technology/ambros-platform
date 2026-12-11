module Api
  module V1
    module Public
      class EventsController < ApplicationController
        def index
          include_past = ActiveModel::Type::Boolean.new.cast(params[:include_past]) == true
          events = CuratedEvent.publicly_visible(include_past: include_past).includes(:branch, :media)
          if params[:site_scope].present? && CuratedEvent::SITE_SCOPES.include?(params[:site_scope].to_s)
            events = events.for_site_scope(params[:site_scope])
          end
          events = events.order(:starts_at, :id)

          render json: {
            events: events.map { |event| serialize_event_list_item(event) }
          }
        end

        def show
          scope_param = params[:site_scope].to_s.strip.downcase
          effective_scope = CuratedEvent::SITE_SCOPES.include?(scope_param) ? scope_param : "ambros"
          # Past events still open (slice W4): a shared link or last year's search result says the
          # event has ended instead of "not found".
          event = CuratedEvent.publicly_visible(include_past: true)
                              .for_site_scope(effective_scope)
                              .includes(:branch, :media)
                              .find_by(slug: params[:slug].to_s.strip.downcase)
          if event.nil?
            render json: {
              error: "not_found",
              code: "event_not_found",
              message: "Event not found."
            }, status: :not_found
            return
          end

          ended = (event.ends_at || event.starts_at) < Time.current
          render json: {
            event: serialize_event_detail(event, ended: ended, scope: effective_scope),
            og: event.og_metadata
          }
        end

        private

        def serialize_event_list_item(event)
          og = event.og_metadata
          base = {
            id: event.id,
            slug: event.slug,
            title: event.title,
            site_scope: event.site_scope,
            timezone: event.timezone,
            starts_at: event.starts_at.iso8601,
            ends_at: event.ends_at&.iso8601,
            age_gate_21: event.age_gate_21,
            branch: serialize_branch(event.branch),
            og_title: og[:title],
            og_description: og[:description]
          }

          # Spec v8 §4.0: the Ambros site has no age gate, so a 21+ event lists like any other
          # (`age_gate_21` now only says who may attend). Its photo still keeps the
          # open-corporate rule: alcohol imagery shows on brand pages only.
          base.merge(
            venue: event.venue,
            summary: event.summary,
            source_kind: event.source_kind,
            is_sample: event.is_sample,
            media: event.media&.public_payload(for_open_corporate: true),
            updated_at: event.updated_at.iso8601
          )
        end

        # An ended event drops its registration link (nothing to sign up for) and points at the next
        # upcoming event with the same name, years aside ("Derby 2026" -> "Derby 2027").
        def serialize_event_detail(event, ended:, scope:)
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
            partner_link_url: ended ? nil : event.partner_link_url,
            source_kind: event.source_kind,
            age_gate_21: event.age_gate_21,
            is_sample: event.is_sample,
            branch: serialize_branch(event.branch),
            media: event.media&.public_payload(for_open_corporate: true),
            updated_at: event.updated_at.iso8601,
            ended: ended,
            next_event: ended ? next_event(event, scope) : nil
          }
        end

        def next_event(event, scope)
          stem = title_stem(event.title)
          return nil if stem.empty?

          # Every upcoming event is checked (only the columns needed), so a match is never cut off.
          upcoming = CuratedEvent.publicly_visible.for_site_scope(scope).where.not(id: event.id)
                                 .order(:starts_at, :id).select(:id, :slug, :title, :starts_at)
          match = upcoming.find { |candidate| title_stem(candidate.title) == stem }
          match && { slug: match.slug, title: match.title, starts_at: match.starts_at.iso8601 }
        end

        def title_stem(title)
          # Unicode-aware, so "島祭 2026" and "島祭 2027" share a stem.
          title.to_s.downcase.gsub(/(?<!\p{Nd})(19|20)\d{2}(?!\p{Nd})/, " ").gsub(/[^\p{L}\p{N}]+/, " ").squish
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
