module Api
  module V1
    module Admin
      # Rewards redemption oversight (p2.06, `current.redemptions`): the list and its CSV export need
      # `view`, a staff cancel needs `manage`. Everyone else gets 403. Rows carry a masked member
      # reference only, never a phone, email or date of birth. Store-scoped pickup fulfillment is
      # p2.07.
      #
      # Slice R5 ("who got what"): the list filters by status, pickup code, item, store, booked
      # dates and an exact member code (RewardRedemptionSearch), pages by cursor, and counts each
      # status for the chips. GET export.csv downloads the same filtered rows, masked the same way,
      # and every export is written to the activity log. A member-code search is a member lookup:
      # it shares the pickup desk's budget (30 per staff member per 10 minutes) and is written to
      # the activity log without the code. Answers are never cached.
      class RewardRedemptionsController < BaseController
        STATUSES = RewardRedemption::STATUSES
        # One export holds at most this many rows; narrower filters get the rest.
        EXPORT_LIMIT = 5_000
        MEMBER_LOOKUP_ACTION = "reward_redemption.member_lookup".freeze
        CSV_HEADERS = [
          "Pickup code", "Member code (masked)", "Item", "Size", "Entries", "Points", "Status",
          "Store", "Pickup day", "Pickup time", "Booked (Guam time)", "Picked up (Guam time)",
          "No-show (Guam time)", "Cancelled (Guam time)", "Expired (Guam time)", "Sent to store (Guam time)"
        ].freeze
        STATUS_WORDS = {
          "pending_pickup" => "Waiting for pickup", "fulfilled" => "Picked up", "no_show" => "No-show (points refunded)",
          "cancelled" => "Cancelled", "expired" => "Expired", "entered" => "Prize drawing entry"
        }.freeze

        before_action :require_redemptions_access!
        # Prepended, so the base controller's sign-in refusals send no-store as well.
        prepend_before_action :no_store, only: %i[index export]

        rescue_from RewardRedemptionError do |error|
          render json: error.as_json, status: error.status
        end

        rescue_from RewardRedemptionSearch::Invalid do |error|
          render json: { error: "validation_failed", code: "invalid_filter", message: error.message,
                         details: { error.field => [ error.message ] } }, status: :unprocessable_content
        end

        def index
          search = RewardRedemptionSearch.new(params, staff_id: current_staff_user.id)
          first_page = params[:cursor].blank?
          # Every page of a member-code search is a lookup: logged and counted against the budget.
          rows, next_cursor = member_lookup(search) { search.page }
          publishable = RewardItem.publishable_media_ids(rows.map { |r| r.reward_item.media_id })
          payload = {
            reward_redemptions: rows.map { |r| RewardShopPayload.staff_redemption(r, publishable_media_ids: publishable) },
            next_cursor: next_cursor,
            statuses: STATUSES,
            can_manage: current_ability.can?("current.redemptions", :manage),
            platform_mode: PlatformMode.current.to_s
          }
          # The status counts and filter choices, on the first page only (the next pages reuse them).
          if first_page
            payload[:status_counts] = search.status_counts
            payload[:filter_items] = RewardItem.order(:title, :id).limit(500).pluck(:id, :title, :kind)
                                               .map { |id, title, kind| { id: id, title: title, kind: kind } }
            payload[:filter_stores] = PickupStore.ordered.pluck(:id, :name).map { |id, name| { id: id, name: name } }
          end
          render json: payload
        end

        # GET /api/v1/admin/reward_redemptions/export.csv: the filtered list as a spreadsheet.
        def export
          search = RewardRedemptionSearch.new(params, staff_id: current_staff_user.id)
          # A member-code export is a lookup too: logged and counted even if it then finds nothing
          # or is too big.
          # One query: one row past the limit says the export is too big, with no separate count.
          rows = member_lookup(search) do
            search.scope.includes(:reward_item, :pickup_store, :consumer_account)
                  .order(created_at: :desc, id: :desc).limit(EXPORT_LIMIT + 1).to_a
          end
          if rows.size > EXPORT_LIMIT
            return render json: {
              error: "validation_failed", code: "export_too_large",
              message: "That's more than #{EXPORT_LIMIT} rows at once. Pick a shorter date range or one item, then download again."
            }, status: :unprocessable_content
          end

          AuditLog.record!(actor: current_staff_user, action: "reward_redemption.exported", target_type: "RewardRedemption",
                           target_id: "export", metadata: { row_count: rows.size, filters: search.audit_filters },
                           request_id: request.request_id)
          filename = "rewards-pickups-#{Time.current.in_time_zone(RewardRedemption::GUAM_TIMEZONE).to_date.iso8601}.csv"
          send_data csv_for(rows), filename: filename, type: "text/csv; charset=utf-8", disposition: "attachment"
        end

        # POST /api/v1/admin/reward_redemptions/:id/cancel: a pending pickup only (409 otherwise).
        # Refunds the points once and puts the item back in stock.
        def cancel
          redemption = RewardRedemption.find_by(id: params[:id])
          raise RewardRedemptionError.new(:redemption_not_found) if redemption.nil?

          result = RewardRedemptionRefund.cancel!(redemption: redemption, source: "staff",
                                                  staff_user: current_staff_user, request_id: request.request_id)
          render json: { reward_redemption: RewardShopPayload.staff_redemption(result.redemption) }
        end

        private

        def require_redemptions_access!
          return if current_ability.can?("current.redemptions", required_level)

          render_auth_error(:forbidden, error: "forbidden", code: "insufficient_permission",
                                        message: "You don't have access to Rewards redemptions.")
        end

        # A member-code search or download is a member lookup: it spends the one budget the pickup
        # desk and the Members screen share (AdminMemberLookupThrottle), and its query runs under
        # that per-staff lock with the activity log entry, which never holds the code itself.
        def member_lookup(search, &block)
          return yield unless search.filters[:member]

          # A refused page (an out-of-date cursor) still counts: the lookup was asked for.
          refused = nil
          result = AdminMemberLookupThrottle.lookup!(staff_user: current_staff_user, action: MEMBER_LOOKUP_ACTION,
                                                     target_type: "RewardRedemption", request_id: request.request_id) do
            rows = begin
              block.call
            rescue RewardRedemptionSearch::Invalid => e
              refused = e
              nil
            end
            [ rows, "search", { by_member_code: true } ]
          end
          raise refused if refused

          result
        rescue AdminMemberLookupThrottle::Limited
          raise RewardRedemptionError.new(:lookup_limited)
        end

        # The export is a read, like the list: `view` is enough (it is masked and audited).
        def read_action?
          %w[index export].include?(action_name)
        end

        def no_store
          response.cache_control.replace(no_store: true)
        end

        # A byte-order mark so Excel reads the accents, then one quoted row per pickup.
        def csv_for(rows)
          lines = [ CSV_HEADERS ] + rows.map { |r| csv_row(r) }
          "\uFEFF" + lines.map { |cells| cells.map { |cell| csv_cell(cell) }.join(",") }.join("\r\n") + "\r\n"
        end

        def csv_row(redemption)
          [
            redemption.confirmation_code, redemption.masked_member_reference, redemption.reward_item.title,
            redemption.selected_size, redemption.entries, redemption.points_spent,
            STATUS_WORDS.fetch(redemption.status, redemption.status), redemption.pickup_store&.name,
            redemption.pickup_date&.iso8601, redemption.window_label, guam(redemption.created_at),
            guam(redemption.id_checked_at), guam(redemption.no_show_at), guam(redemption.cancelled_at),
            guam(redemption.expired_at), guam(redemption.dispatched_at)
          ]
        end

        def guam(time)
          time&.in_time_zone(RewardRedemption::GUAM_TIMEZONE)&.strftime("%Y-%m-%d %H:%M")
        end

        # Every cell quoted. A cell a spreadsheet would read as a formula (=, +, -, @ first, also
        # after leading spaces or line breaks, or a tab, return or line break first) gets a leading
        # apostrophe, so an item title can never run as a formula.
        FORMULA_START = /\A(?:\s*[=+\-@]|[\t\r\n])/
        def csv_cell(value)
          text = value.to_s
          text = "'#{text}" if text.match?(FORMULA_START)
          "\"#{text.gsub('"', '""')}\""
        end
      end
    end
  end
end
