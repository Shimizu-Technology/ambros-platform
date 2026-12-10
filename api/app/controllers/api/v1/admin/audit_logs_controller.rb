module Api
  module V1
    module Admin
      # The Activity log. Each entry carries its raw stored fields plus a plain sentence built at
      # read time by AuditLogPresenter; nothing stored is changed.
      #
      # Filters (all optional, combined with AND):
      # - actor: a staff user id, "system" (Automatic) or "member" (a Rewards member)
      # - area: one of AuditLogVocabulary::AREAS keys
      # - from, to: Guam calendar dates (YYYY-MM-DD), inclusive
      # - include_automatic: "false" hides Automatic entries (ignored when actor=system)
      # - action_filter: one exact action name
      class AuditLogsController < BaseController
        before_action -> { require_permission!("admin.audit_logs", :view) }

        DEFAULT_PER_PAGE = 25
        MAX_PER_PAGE = 100
        GUAM = ActiveSupport::TimeZone["Pacific/Guam"]

        class InvalidFilter < StandardError; end

        def index
          per_page = params.fetch(:per_page, DEFAULT_PER_PAGE).to_i.clamp(1, MAX_PER_PAGE)

          scope = filtered_scope(AuditLog.order(created_at: :desc, id: :desc))

          total_count = scope.count
          total_pages = [ (total_count.to_f / per_page).ceil, 1 ].max
          # A page past the end (an old link, or entries filtered away) shows the last page instead.
          page = params.fetch(:page, 1).to_i.clamp(1, total_pages)
          logs = scope.offset((page - 1) * per_page).limit(per_page).to_a
          presented = AuditLogPresenter.present(logs)

          render json: {
            audit_logs: logs.zip(presented).map { |log, words| serialize_audit_log(log).merge(words) },
            pagination: {
              page: page,
              per_page: per_page,
              total_count: total_count,
              total_pages: total_pages
            },
            filters: {
              people: people_options,
              areas: AuditLogVocabulary::AREAS.map { |area| { key: area.key, label: area.label } }
            }
          }
        rescue InvalidFilter => e
          render json: { error: "validation_failed", code: "invalid_filter", message: e.message },
                 status: :unprocessable_content
        end

        private

        def filtered_scope(scope)
          scope = scope.where(action: params[:action_filter]) if params[:action_filter].present?
          actor = params[:actor].to_s.strip
          scope = filter_actor(scope, actor) if actor.present?
          if params[:area].present?
            raise InvalidFilter, "Choose an area from the list." unless AuditLogVocabulary::AREAS_BY_KEY.key?(params[:area])

            scope = AuditLogVocabulary.scope_for_area(scope, params[:area])
          end
          scope = filter_dates(scope)
          # Automatic means what the presenter means: the system role with no staff member behind it.
          if params[:include_automatic].to_s == "false" && actor != "system"
            scope = scope.where.not(actor_role: "system", actor_staff_user_id: nil)
          end
          scope
        end

        def filter_actor(scope, actor)
          case actor
          when "system" then scope.where(actor_role: "system", actor_staff_user_id: nil)
          when "member" then scope.where(actor_role: "consumer", actor_staff_user_id: nil)
          when /\A\d+\z/ then scope.where(actor_staff_user_id: actor.to_i)
          else raise InvalidFilter, "Choose a person from the list."
          end
        end

        def filter_dates(scope)
          from = guam_date(params[:from])
          to = guam_date(params[:to])
          raise InvalidFilter, "The start date must be on or before the end date." if from && to && from > to

          scope = scope.where(created_at: GUAM.local(from.year, from.month, from.day)..) if from
          scope = scope.where(created_at: ...GUAM.local(to.year, to.month, to.day).next_day) if to
          scope
        end

        DATE_FORMAT = /\A\d{4}-\d{2}-\d{2}\z/

        # Only YYYY-MM-DD: Date.iso8601 alone also takes 20261210, week dates and six-digit years.
        def guam_date(value)
          return nil if value.blank?
          raise InvalidFilter, "Dates must look like 2026-12-10." unless DATE_FORMAT.match?(value.to_s)

          Date.iso8601(value.to_s)
        rescue ArgumentError
          raise InvalidFilter, "Dates must look like 2026-12-10."
        end

        # Everyone who appears in the log as the person who did something, by current name.
        def people_options
          ids = AuditLog.where.not(actor_staff_user_id: nil).distinct.pluck(:actor_staff_user_id)
          StaffUser.where(id: ids).map do |staff|
            name = staff.full_name.to_s.strip.presence || "A staff member"
            { id: staff.id, name: staff.deactivated? ? "#{name} #{AuditLogPresenter::NO_LONGER_ACTIVE}" : name }
          end.sort_by { |person| person[:name].downcase }
        end

        def serialize_audit_log(log)
          {
            id: log.id,
            actor_staff_user_id: log.actor_staff_user_id,
            actor_role: log.actor_role,
            action: log.action,
            target_type: log.target_type,
            target_id: log.target_id,
            metadata_json: log.metadata_json,
            request_id: log.request_id,
            created_at: log.created_at.iso8601
          }
        end
      end
    end
  end
end
