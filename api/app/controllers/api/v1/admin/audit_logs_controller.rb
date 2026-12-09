module Api
  module V1
    module Admin
      class AuditLogsController < BaseController
        before_action -> { require_permission!("admin.audit_logs", :view) }

        DEFAULT_PER_PAGE = 25
        MAX_PER_PAGE = 100

        def index
          page = [ params.fetch(:page, 1).to_i, 1 ].max
          per_page = params.fetch(:per_page, DEFAULT_PER_PAGE).to_i.clamp(1, MAX_PER_PAGE)

          scope = AuditLog.order(created_at: :desc, id: :desc)
          scope = scope.where(action: params[:action_filter]) if params[:action_filter].present?

          total_count = scope.count
          total_pages = [ (total_count.to_f / per_page).ceil, 1 ].max
          logs = scope.offset((page - 1) * per_page).limit(per_page)

          render json: {
            audit_logs: logs.map { |log| serialize_audit_log(log) },
            pagination: {
              page: page,
              per_page: per_page,
              total_count: total_count,
              total_pages: total_pages
            }
          }
        end

        private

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
