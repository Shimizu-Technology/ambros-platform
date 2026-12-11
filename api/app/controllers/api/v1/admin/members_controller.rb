module Api
  module V1
    module Admin
      # Members (slice M1, `current.members`: view, sensitive, so two-step sign-in applies when the
      # Owner turns it on). Lookup only: there is no list of members and no partial match. Staff
      # type one exact identifier, the whole phone number, the member code or a pickup code, and
      # get a short-lived token for that member's page. The phone number is never sent back, and
      # the member shows by a masked member code and a masked phone (last two digits).
      #
      # Every lookup is written to the activity log without what was typed, and counts against the
      # one member-lookup budget per staff member that the pickup desk and the Pickups list share
      # (AdminMemberLookupThrottle), and a budget per connection (Rack::Attack
      # "admin/member_lookup/ip"). An unknown identifier and an account that can't be shown
      # (closed, or never finished signing up) get the same plain "No member found", so the box
      # can't be used to find out who is a member. Answers are never cached.
      #
      #   POST /api/v1/admin/members/lookup          exactly one of { phone } { member_code } { pickup_code }
      #   GET  /api/v1/admin/members/:id             the member, and the first page of each list
      #   GET  /api/v1/admin/members/:id/ledger      ?before= the next page of points history
      #   GET  /api/v1/admin/members/:id/redemptions ?before= the next page of pickups and entries
      #
      # Slice M2 adds changes, each behind its own permission on top of current.members, and each
      # answered with the member's page as it is afterwards (AdminMemberActions has the rules):
      #   POST /api/v1/admin/members/:id/adjust_points  current.member_points   { points, reason, note, request_key }
      #   POST /api/v1/admin/members/:id/suspend        current.member_accounts { reason, cancel_pickups }
      #   POST /api/v1/admin/members/:id/unsuspend      current.member_accounts
      #   POST /api/v1/admin/members/:id/close          current.member_accounts (answers { closed: true })
      class MembersController < BaseController
        PERMISSION = "current.members".freeze
        POINTS_PERMISSION = "current.member_points".freeze
        ACCOUNTS_PERMISSION = "current.member_accounts".freeze
        ACCOUNT_ACTIONS = %w[suspend unsuspend close].freeze
        LOOKUP_ACTION = "member.lookup".freeze
        IDENTIFIERS = %w[phone member_code pickup_code].freeze
        NOT_FOUND = "No member found. Check the number or code and try again.".freeze
        INVALID = {
          "phone" => "Type the whole phone number, with the area code.",
          "member_code" => "Type the whole member code, like CGR-7K3QXM2P9A.",
          "pickup_code" => "Type the whole pickup code, like CG-7K3QXM."
        }.freeze

        # Prepended, so the base controller's sign-in, deactivation and two-step refusals send
        # no-store as well.
        prepend_before_action :no_store
        before_action -> { require_permission!(PERMISSION, :view, message: "You don't have access to Rewards members.") }
        before_action(only: :adjust_points) do
          require_permission!(POINTS_PERMISSION, :manage, message: "You don't have access to change members' points.")
        end
        before_action(only: ACCOUNT_ACTIONS.map(&:to_sym)) do
          require_permission!(ACCOUNTS_PERMISSION, :manage, message: "You don't have access to pause or close member accounts.")
        end
        before_action :load_member!, except: :lookup

        rescue_from AdminMemberActions::Refused do |error|
          render json: { error: error.status == :not_found ? "not_found" : "validation_failed", code: error.code,
                         message: error.message }, status: error.status
        end

        rescue_from AdminMemberLookupThrottle::Limited do |error|
          response.set_header("Retry-After", error.retry_after.to_s)
          render json: { error: "rate_limited", code: "lookup_limited",
                         message: "That's a lot of lookups in a few minutes. Wait about 10 minutes, then try again." },
                 status: :too_many_requests
        end

        def lookup
          method, raw = one_identifier
          return if performed?

          # The format first: a typo never spends the budget.
          value = normalize(method, raw)
          return render_invalid(INVALID.fetch(method)) if value.nil?

          account = AdminMemberLookupThrottle.lookup!(staff_user: current_staff_user, action: LOOKUP_ACTION,
                                                      target_type: "ConsumerAccount", request_id: request.request_id) do
            found = find_account(method, value)
            [ found, found&.id || "none", { method: method, found: found.present? } ]
          end
          return render_not_found if account.nil?

          render json: { member: { id: AdminMemberHistory.token_for(account, current_staff_user) } }
        end

        def show
          render_member(@account)
        end

        def adjust_points
          AdminMemberActions.adjust_points!(
            account: @account, staff_user: current_staff_user, owner: current_ability.owner?,
            points: params[:points], reason: params[:reason], note: params[:note],
            request_key: params[:request_key], request_id: request.request_id
          )
          render_member(@account)
        end

        def suspend
          AdminMemberActions.suspend!(
            account: @account, staff_user: current_staff_user, reason: params[:reason],
            cancel_pickups: ActiveModel::Type::Boolean.new.cast(params[:cancel_pickups]) == true,
            request_id: request.request_id
          )
          render_member(@account)
        end

        def unsuspend
          AdminMemberActions.unsuspend!(account: @account, staff_user: current_staff_user, request_id: request.request_id)
          render_member(@account)
        end

        def close
          result = ConsumerAccountClosure.call(account: @account, staff_user: current_staff_user, request_id: request.request_id)
          return render_not_found unless result == :closed

          render json: { closed: true }
        end

        def ledger
          before = cursor
          return if performed?

          rows, next_cursor = AdminMemberHistory.new(@account).ledger_page(before: before)
          render json: { ledger: rows, ledger_next: next_cursor }
        end

        def redemptions
          before = cursor
          return if performed?

          rows, next_cursor = AdminMemberHistory.new(@account).redemptions_page(before: before)
          render json: { redemptions: rows, redemptions_next: next_cursor }
        end

        private

        def read_action?
          %w[lookup show ledger redemptions].include?(action_name)
        end

        # Read fresh after a change, so the page shows the new balance, status and rows.
        def render_member(account)
          history = AdminMemberHistory.new(account.reload)
          ledger, ledger_next = history.ledger_page
          redemptions, redemptions_next = history.redemptions_page
          render json: {
            member: history.summary(params[:id]),
            ledger: ledger, ledger_next: ledger_next,
            redemptions: redemptions, redemptions_next: redemptions_next
          }
        end

        # Exactly one identifier, so a request can't try a phone and a code at once.
        def one_identifier
          given = IDENTIFIERS.select { |key| params[key].to_s.strip.present? }
          return [ given.first, params[given.first].to_s ] if given.size == 1

          render_invalid("Type a phone number, a member code or a pickup code.")
        end

        def normalize(method, raw)
          case method
          when "phone" then ConsumerPhone.normalize(raw)
          when "member_code" then AdminMemberHistory.normalize_member_code(raw)
          when "pickup_code" then AdminMemberHistory.normalize_pickup_code(raw)
          end
        end

        # One query for each kind, open accounts only, so a hit and a miss take the same path.
        def find_account(method, value)
          active = ConsumerAccount.where(status: AdminMemberHistory::VISIBLE_STATUSES)
          case method
          when "phone" then active.find_by(phone_e164: value)
          when "member_code" then active.find_by(public_reference: value)
          when "pickup_code"
            active.find_by(id: RewardRedemption.where(confirmation_code: value).select(:consumer_account_id))
          end
        end

        # A token that's forged, expired, someone else's, or for an account that can't be shown
        # now: all read "No member found", the same as a lookup miss.
        def load_member!
          @account = AdminMemberHistory.account_for(params[:id], current_staff_user)
          render_not_found if @account.nil?
        end

        def cursor
          return nil if params[:before].blank?

          StaffAbility.strict_id(params[:before].to_s) || render_invalid("That page link is out of date. Look the member up again.")
        end

        def render_not_found
          render json: { error: "not_found", code: "member_not_found", message: NOT_FOUND }, status: :not_found
        end

        def render_invalid(message)
          render json: { error: "validation_failed", code: "invalid_lookup", message: message }, status: :unprocessable_content
          nil
        end

        def no_store
          response.cache_control.replace(no_store: true)
        end
      end
    end
  end
end
