module Api
  module V1
    module Admin
      # The Rewards report (slice TB-dash): counts and totals for anyone who can see some part of
      # Rewards (StaffAbility::REWARDS_REPORT_KEYS), never a member's details. Claims per QR batch
      # need `current.qr_batches` (view), like the QR cards screen; for everyone else `batches` is
      # left out. `can_export_members` says whether this person may download the member list
      # (`current.member_export`). Never cached.
      #
      #   GET /api/v1/admin/rewards_report
      class RewardsReportController < BaseController
        before_action :require_report_access!

        def show
          response.headers["Cache-Control"] = "no-store"
          report = RewardsReport.new(include_batches: current_ability.can?("current.qr_batches", :view))
          render json: report.as_json.merge(
            can_export_members: current_ability.can?("current.member_export", :view),
            daily_points_cap: SiteSetting.rewards_daily_points_cap
          )
        end

        private

        def require_report_access!
          require_any_permission!(StaffAbility::REWARDS_REPORT_KEYS, :view,
                                  message: "You don't have access to the Rewards report.")
        end
      end
    end
  end
end
