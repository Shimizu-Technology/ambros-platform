module Api
  module V1
    module Rewards
      # GET /api/v1/rewards/history?before=<cursor>: the signed-in member's own points history
      # (slice M5), newest first, PER_PAGE rows at a time. A paused or closed member gets the
      # usual auth error from authenticate_consumer!.
      class HistoryController < BaseController
        # Ledger ids are bigint; a longer cursor is malformed, not a database error.
        MAX_ID = (2**63) - 1

        # Prepended, so a 401 from sign-in carries no-store too.
        prepend_before_action :no_store
        before_action :authenticate_consumer!

        def index
          before = nil
          if params[:before].present?
            before = StaffAbility.strict_id(params[:before].to_s)
            before = nil if before && before > MAX_ID
            if before.nil?
              render json: { error: "validation_failed", code: "invalid_cursor", message: "That page is out of date. Refresh and try again." },
                     status: :unprocessable_content
              return
            end
          end

          rows, next_cursor = MemberRewardsHistory.new(current_consumer_account).page(before: before)
          render json: {
            history: rows,
            history_next: next_cursor,
            points_balance: RewardLedgerEntry.balance_for(current_consumer_account.id)
          }
        end

        private

        def no_store
          response.set_header("Cache-Control", "no-store")
        end
      end
    end
  end
end
