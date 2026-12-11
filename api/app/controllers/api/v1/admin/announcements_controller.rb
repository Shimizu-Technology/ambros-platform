module Api
  module V1
    module Admin
      class AnnouncementsController < BaseController
        before_action :require_announcement_access!

        def index
          announcements = scoped_announcements.includes(:branch).order(starts_at: :desc, id: :desc).to_a
          @public_announcement_ids = PublicVisibility.announcement_ids(announcements.map(&:id), now: status_now)
          branches = scoped_branch_refs.ordered

          render json: {
            announcements: announcements.map { |announcement| serialize_admin_announcement(announcement) },
            branches: branches.map { |branch| serialize_branch_ref(branch) },
            manageable_branches: manageable_branch_refs.ordered.map { |branch| serialize_branch_ref(branch) },
            can_manage_global: current_ability.manage_global_announcements?
          }
        end

        def create
          attrs = announcement_params
          valid_branch_id, target_branch_id = parse_branch_id(attrs[:branch_id])
          return render_invalid_branch_id unless valid_branch_id

          unless current_ability.manage_announcements?(branch_id: target_branch_id)
            render_announcement_forbidden
            return
          end

          announcement = Announcement.new(attrs.merge(branch_id: target_branch_id))

          ActiveRecord::Base.transaction do
            announcement.save!

            AuditLog.record!(
              actor: current_staff_user,
              action: "announcement.created",
              target_type: "Announcement",
              target_id: announcement.id,
              metadata: {
                branch_id: announcement.branch_id,
                scope: announcement.branch_id ? "branch" : "global",
                active: announcement.active
              },
              request_id: request.request_id
            )
          end

          render json: { announcement: serialize_admin_announcement(announcement.reload) }, status: :created
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        end

        def update
          announcement = Announcement.includes(:branch).find_by(id: params[:id])
          return render_announcement_not_found if announcement.nil?
          return render_announcement_forbidden unless current_ability.manage_announcements?(branch_id: announcement.branch_id)

          attrs = announcement_params
          if attrs.key?(:branch_id)
            valid_branch_id, next_branch_id = parse_branch_id(attrs[:branch_id])
            return render_invalid_branch_id unless valid_branch_id

            unless current_ability.manage_announcements?(branch_id: next_branch_id)
              render_announcement_forbidden
              return
            end
            attrs[:branch_id] = next_branch_id
          end

          ActiveRecord::Base.transaction do
            announcement.assign_attributes(attrs)
            changed_fields = announcement.changed.sort
            announcement.save!

            if changed_fields.any?
              AuditLog.record!(
                actor: current_staff_user,
                action: "announcement.updated",
                target_type: "Announcement",
                target_id: announcement.id,
                metadata: {
                  branch_id: announcement.branch_id,
                  scope: announcement.branch_id ? "branch" : "global",
                  updated_fields: changed_fields
                },
                request_id: request.request_id
              )
            end
          end

          render json: { announcement: serialize_admin_announcement(announcement.reload) }
        rescue ActiveRecord::RecordInvalid => e
          render_validation_error(e.record)
        end

        def destroy
          announcement = Announcement.find_by(id: params[:id])
          return render_announcement_not_found if announcement.nil?
          return render_announcement_forbidden unless current_ability.manage_announcements?(branch_id: announcement.branch_id)

          ActiveRecord::Base.transaction do
            branch_id = announcement.branch_id
            announcement_id = announcement.id
            announcement.destroy!

            AuditLog.record!(
              actor: current_staff_user,
              action: "announcement.deleted",
              target_type: "Announcement",
              target_id: announcement_id,
              metadata: {
                branch_id: branch_id,
                scope: branch_id ? "branch" : "global"
              },
              request_id: request.request_id
            )
          end

          render json: { deleted: true, id: announcement.id }
        end

        private

        def require_announcement_access!
          return if current_ability.can_any?("ambros.announcements", required_level)

          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "insufficient_permission",
            message: "You do not have permission to manage announcements."
          )
        end

        def parse_branch_id(raw_value)
          return [ true, nil ] if raw_value.nil? || (raw_value.is_a?(String) && raw_value.strip.empty?)

          if raw_value.is_a?(Integer)
            return raw_value.positive? ? [ true, raw_value ] : [ false, nil ]
          end

          if raw_value.is_a?(String) && /\A\d+\z/.match?(raw_value.strip)
            parsed = raw_value.strip.to_i
            return parsed.positive? ? [ true, parsed ] : [ false, nil ]
          end

          [ false, nil ]
        end

        def render_invalid_branch_id
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: "Branch must be a valid branch ID",
            details: { branch_id: [ "must be a valid branch ID" ] }
          }, status: :unprocessable_content
        end

        def render_announcement_forbidden
          render_auth_error(
            :forbidden,
            error: "forbidden",
            code: "announcement_scope_forbidden",
            message: "You can only manage announcements for your assigned Oceania branch."
          )
        end

        def render_announcement_not_found
          render json: {
            error: "not_found",
            code: "announcement_not_found",
            message: "Announcement not found."
          }, status: :not_found
        end

        def render_validation_error(record)
          render json: {
            error: "validation_failed",
            code: "validation_failed",
            message: record.errors.full_messages.to_sentence,
            details: record.errors.messages
          }, status: :unprocessable_content
        end

        # Reads follow the `view` scope: all-scope sees every announcement (including global
        # ones, branch_id NULL); branch(B) sees only B's.
        def scoped_announcements
          branch_ids = current_ability.branch_ids_for("ambros.announcements", :view)
          return Announcement.all if branch_ids.nil?

          Announcement.where(branch_id: branch_ids)
        end

        def scoped_branch_refs
          branch_ids = current_ability.branch_ids_for("ambros.announcements", :view)
          return Branch.all if branch_ids.nil?

          Branch.where(id: branch_ids)
        end

        # The write picker follows the `manage` scope, so someone who views everywhere but manages
        # one branch is offered (and defaults to) the branch they can actually write to.
        def manageable_branch_refs
          branch_ids = current_ability.branch_ids_for("ambros.announcements", :manage)
          return Branch.all if branch_ids.nil?

          Branch.where(id: branch_ids)
        end

        def serialize_branch_ref(branch)
          {
            id: branch.id,
            slug: branch.slug,
            name: branch.name,
            territory_code: branch.territory_code,
            timezone: branch.timezone
          }
        end

        def announcement_params
          source = params[:announcement].is_a?(ActionController::Parameters) ? params[:announcement] : params
          source.permit(
            :title,
            :body,
            :cta_label,
            :cta_url,
            :branch_id,
            :timezone,
            :starts_at,
            :ends_at,
            :active
          )
        end

        # "See it on the website" (PublicVisibility): one query for the whole list on index, or one
        # for the single record a create or update returns.
        # One moment per request, so an announcement's status and its "shown on the site" answer
        # can never disagree at a start or end boundary.
        def status_now
          @status_now ||= Time.current
        end

        def publicly_visible_announcement?(record)
          ids = @public_announcement_ids || PublicVisibility.announcement_ids([ record.id ], now: status_now)
          ids.include?(record.id)
        end

        def serialize_admin_announcement(announcement)
          {
            id: announcement.id,
            publicly_visible: publicly_visible_announcement?(announcement),
            title: announcement.title,
            body: announcement.body,
            cta_label: announcement.cta_label,
            cta_url: announcement.cta_url,
            branch_id: announcement.branch_id,
            branch_slug: announcement.branch&.slug,
            branch_name: announcement.branch&.name,
            timezone: announcement.timezone,
            starts_at: announcement.starts_at.iso8601,
            ends_at: announcement.ends_at&.iso8601,
            active: announcement.active,
            status: announcement.status_at(status_now),
            created_at: announcement.created_at.iso8601,
            updated_at: announcement.updated_at.iso8601
          }
        end
      end
    end
  end
end
