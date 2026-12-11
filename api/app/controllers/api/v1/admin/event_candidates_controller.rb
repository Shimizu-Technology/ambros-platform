module Api
  module V1
    module Admin
      # The Current Guam curation queue (p2.02, spec §5). Polled HåfaPass events wait here as
      # candidates; nothing publishes until someone with `current.events` manage promotes one into
      # a curated_events row (site_scope current, source_kind hafapass) or ignores it. Viewing needs
      # `current.events` view. Both decisions are audit-logged.
      class EventCandidatesController < BaseController
        PERMISSION = "current.events".freeze
        FILTERS = %w[candidate ignored promoted all].freeze
        LIMIT = 200
        FALLBACK_SUMMARY = "Tickets and details on HåfaPass.".freeze
        # Past events drop out of the queue a day after they start (the Overview counts the same window).
        RECENT_FROM = -> { 1.day.ago }

        class Conflict < StandardError; end
        class InvalidLink < StandardError; end

        before_action :require_view!
        before_action :require_manage!, only: %i[promote ignore]
        before_action :set_snapshot, only: %i[promote ignore]

        def index
          filter = params[:status].to_s.presence_in(FILTERS) || "candidate"
          # Past events drop out of the queue a day after they start. The tab counts use the same
          # window, so a count never promises rows the list won't show.
          recent = ExternalEventSnapshot.where("starts_at IS NULL OR starts_at >= ?", RECENT_FROM.call)
          rel = recent.includes(:curated_event)
          rel = rel.where(status: filter) unless filter == "all"
          snapshots = rel.order(Arel.sql("starts_at ASC NULLS LAST"), :id).limit(LIMIT)

          render json: {
            event_candidates: snapshots.map { |snapshot| serialize(snapshot) },
            counts: recent.group(:status).count,
            feed: {
              configured: HafapassConfig.api_base_url.present?,
              web_base_url: HafapassConfig.web_base_url,
              last_synced_at: ExternalEventSnapshot.maximum(:synced_at)&.iso8601
            },
            can_manage: current_ability.can?(PERMISSION, :manage)
          }
        end

        def promote
          event = nil
          ActiveRecord::Base.transaction do
            @snapshot.lock!
            raise Conflict unless @snapshot.candidate?

            event = CuratedEvent.create!(curated_event_attributes)
            @snapshot.update!(status: "promoted", curated_event: event, decided_at: Time.current,
                              decided_by_staff_user: current_staff_user)

            AuditLog.record!(
              actor: current_staff_user,
              action: "event_candidate.promoted",
              target_type: "ExternalEventSnapshot",
              target_id: @snapshot.id,
              metadata: {
                source: @snapshot.source,
                external_id: @snapshot.external_id,
                curated_event_id: event.id,
                slug: event.slug,
                age_gate_21: event.age_gate_21,
                link_kind: pasted_link? ? "distribution_link" : "utm_fallback"
              },
              request_id: request.request_id
            )
          end

          render json: { event_candidate: serialize(@snapshot.reload), curated_event: { id: event.id, slug: event.slug } },
                 status: :created
        rescue Conflict
          render_conflict
        rescue InvalidLink => e
          render json: { error: "validation_failed", code: e.message, message: invalid_link_message(e.message),
                         details: { partner_link_url: [ invalid_link_message(e.message) ] } }, status: :unprocessable_content
        rescue ActiveRecord::RecordInvalid => e
          render json: { error: "validation_failed", code: "validation_failed", message: e.record.errors.full_messages.to_sentence,
                         details: e.record.errors.messages }, status: :unprocessable_content
        end

        def ignore
          ActiveRecord::Base.transaction do
            @snapshot.lock!
            raise Conflict unless @snapshot.candidate?

            @snapshot.update!(status: "ignored", decided_at: Time.current, decided_by_staff_user: current_staff_user)
            AuditLog.record!(
              actor: current_staff_user,
              action: "event_candidate.ignored",
              target_type: "ExternalEventSnapshot",
              target_id: @snapshot.id,
              metadata: { source: @snapshot.source, external_id: @snapshot.external_id },
              request_id: request.request_id
            )
          end

          render json: { event_candidate: serialize(@snapshot) }
        rescue Conflict
          render_conflict
        end

        private

        def require_view!
          return if current_ability.can?(PERMISSION, :view)

          render_forbidden("You don't have access to Current Guam events.")
        end

        def require_manage!
          return if current_ability.can?(PERMISSION, :manage)

          render_forbidden("You can view the HåfaPass queue but not promote or ignore events.")
        end

        def render_forbidden(message)
          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission", message: message)
        end

        def render_conflict
          render json: { error: "conflict", code: "already_decided",
                         message: "Someone already promoted or ignored this event. Refresh the queue." }, status: :conflict
        end

        def set_snapshot
          id = StaffAbility.strict_id(params[:id])
          @snapshot = id && ExternalEventSnapshot.find_by(id: id)
          return if @snapshot

          render json: { error: "not_found", code: "event_candidate_not_found", message: "Event candidate not found." },
                 status: :not_found
        end

        def promote_params
          source = params[:event_candidate].is_a?(ActionController::Parameters) ? params[:event_candidate] : params
          source.permit(:partner_link_url, :age_gate_21, :giveaway, :summary)
        end

        def pasted_link?
          promote_params[:partner_link_url].to_s.strip.present?
        end

        # A pasted /go/:code link must be on the HåfaPass host; without one, the event's HåfaPass
        # page with Current Guam UTM tags.
        def partner_link_url
          if pasted_link?
            pasted = promote_params[:partner_link_url].to_s.strip
            raise InvalidLink, "invalid_partner_link" unless HafapassConfig.distribution_link?(pasted)

            return pasted
          end

          HafapassConfig.event_url(@snapshot.slug) || raise(InvalidLink, "partner_link_unavailable")
        end

        def invalid_link_message(code)
          if code == "partner_link_unavailable"
            "This event has no HåfaPass page to link to. Paste its HåfaPass /go/ link."
          else
            "Paste a HåfaPass link that looks like #{HafapassConfig.web_base_url || 'https://<HåfaPass site>'}/go/CODE, or leave it blank to use the event page."
          end
        end

        def curated_event_attributes
          bool = ActiveModel::Type::Boolean.new
          starts_at = @snapshot.starts_at
          ends_at = @snapshot.ends_at
          timezone = @snapshot.payload["timezone"].to_s.presence
          timezone = "Pacific/Guam" unless timezone && TZInfo::Timezone.all_identifiers.include?(timezone)
          {
            slug: unique_slug,
            title: @snapshot.title.to_s.truncate(200),
            site_scope: "current",
            timezone: timezone,
            starts_at: starts_at,
            ends_at: ends_at && starts_at && ends_at >= starts_at ? ends_at : nil,
            venue: @snapshot.venue,
            summary: promote_params[:summary].to_s.strip.presence || @snapshot.summary || FALLBACK_SUMMARY,
            partner_link_url: partner_link_url,
            source_kind: "hafapass",
            # HåfaPass's own 21+ marking always carries over; staff can add it to any other event.
            age_gate_21: @snapshot.adults_only? || bool.cast(promote_params[:age_gate_21]) == true,
            giveaway: bool.cast(promote_params[:giveaway]) == true,
            # Slice W4: the ticket price travels with the event (the public feed never reads snapshots).
            price_from_cents: price_from_cents,
            is_sample: false,
            active: true
          }
        end

        # The column is a 4-byte integer: an out-of-range price is dropped, never a failed promote.
        PRICE_MAX_CENTS = 2_147_483_647

        def price_from_cents
          cents = @snapshot.payload["price_from_cents"]
          cents.is_a?(Integer) && cents.between?(0, PRICE_MAX_CENTS) ? cents : nil
        end

        # Ends with the snapshot's own id, so two events whose upstream slugs share a truncated
        # base can never race to the same slug (snapshot ids are unique). The unique index stays
        # the backstop.
        def unique_slug
          stem = (@snapshot.slug || @snapshot.external_id).to_s.parameterize.first(64).delete_suffix("-")
          [ "hafapass", stem.presence, @snapshot.id ].compact.join("-")
        end

        def serialize(snapshot)
          event = snapshot.curated_event
          {
            id: snapshot.id,
            source: snapshot.source,
            external_id: snapshot.external_id,
            status: snapshot.status,
            title: snapshot.title,
            slug: snapshot.slug,
            starts_at: snapshot.starts_at&.iso8601,
            ends_at: snapshot.ends_at&.iso8601,
            venue: snapshot.venue,
            summary: snapshot.summary,
            category_label: snapshot.payload["category_label"],
            organizer_name: snapshot.payload["organizer_name"],
            price_from_cents: snapshot.payload["price_from_cents"],
            age_restriction: snapshot.age_restriction,
            adults_only: snapshot.adults_only?,
            hafapass_url: HafapassConfig.event_url(snapshot.slug),
            synced_at: snapshot.synced_at.iso8601,
            decided_at: snapshot.decided_at&.iso8601,
            curated_event: event && { id: event.id, slug: event.slug, active: event.active, partner_link_url: event.partner_link_url }
          }
        end
      end
    end
  end
end
