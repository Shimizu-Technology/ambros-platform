module Api
  module V1
    module Admin
      # Imported member lists for email campaigns (slice N4), under current.campaigns: `view` (or
      # current.campaign_approvals) to see them, `manage` to import from a CSV or remove one. A list holds member ids and consent
      # sources only; the file and every phone and email in it are dropped once matched.
      #
      #   GET    /member_lists
      #   POST   /member_lists        multipart { name, file } or JSON { name, csv }
      #   DELETE /member_lists/:id    refused while a campaign that isn't finished still uses it
      class MemberListsController < BaseController
        PERMISSION = "current.campaigns".freeze

        prepend_before_action :no_store
        before_action :require_access!

        def index
          lists = MemberList.order(created_at: :desc).limit(200).includes(:created_by_staff_user)
          render json: { lists: lists.map { |l| list_json(l) }, can_manage: current_ability.can?(PERMISSION, :manage),
                         max_rows: MemberListImport::MAX_ROWS }
        end

        def create
          result = MemberListImport.import!(name: params[:name], csv: params[:file].presence || params[:csv].to_s,
                                            staff_user: current_staff_user)
          AuditLog.record!(actor: current_staff_user, action: "member_list.imported", target_type: "MemberList",
                           target_id: result.list.id, request_id: request.request_id,
                           metadata: { title: result.list.name, rows_total: result.rows_total, matched: result.matched,
                                       refused: result.refused })
          render json: { list: list_json(result.list) }, status: :created
        rescue MemberListImport::Invalid => e
          render json: { error: "invalid_file", code: "invalid_file", message: e.message }, status: :unprocessable_entity
        rescue ActiveRecord::RecordInvalid => e
          render json: { error: "invalid", code: "invalid", message: e.record.errors.full_messages.first },
                 status: :unprocessable_entity
        end

        def destroy
          list = MemberList.find_by(id: StaffAbility.strict_id(params[:id].to_s))
          return render json: { error: "not_found", code: "not_found", message: "That list no longer exists." }, status: :not_found if list.nil?

          in_use = EmailCampaign.where.not(status: %w[sent stopped]).where("segment->>'kind' = 'list'")
                                .where("segment->>'member_list_id' = ?", list.id.to_s).exists?
          if in_use
            return render json: { error: "in_use", code: "in_use",
                                  message: "An email that hasn't gone out yet uses this list. Change that email first." },
                          status: :conflict
          end

          list.destroy!
          AuditLog.record!(actor: current_staff_user, action: "member_list.deleted", target_type: "MemberList",
                           target_id: list.id, request_id: request.request_id, metadata: { title: list.name })
          head :no_content
        end

        private

        def require_access!
          level = action_name == "index" ? :view : :manage
          return if current_ability.can?(PERMISSION, level)
          # Approvers see the lists their campaigns use, as they see them in a campaign's audience.
          return if level == :view && current_ability.can?(EmailCampaignsController::APPROVAL_PERMISSION, :manage)

          render_permission_denied(level == :view ? "You don't have access to member lists." :
                                                    "You can look at member lists, but not add or remove them.")
        end

        def no_store
          response.cache_control.replace(no_store: true)
        end

        def list_json(list)
          {
            id: list.id,
            name: list.name,
            rows_total: list.rows_total,
            matched_count: list.matched_count,
            refused: list.refused_counts.map do |reason, count|
              { reason: reason, words: MemberListImport::REFUSAL_WORDS.fetch(reason, reason), count: count }
            end,
            created_by: RewardShopPayload.staff_name(list.created_by_staff_user),
            created_at: list.created_at.iso8601
          }
        end
      end
    end
  end
end
