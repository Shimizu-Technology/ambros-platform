module Api
  module V1
    module Admin
      # Members (slice M1, `current.members`: view, sensitive, so two-step sign-in applies when the
      # Owner turns it on). Lookup only: there is no list of members and no partial match. Staff
      # type one exact identifier, the whole phone number, the member code or a pickup code, and
      # get a short-lived token for that member's page. The phone number is never sent back, and
      # the member shows by a masked member code and the masked phone.
      #
      # Every lookup is written to the activity log without what was typed, and counts against a
      # budget per staff member (LOOKUPS_PER_WINDOW in LOOKUP_WINDOW) and per connection
      # (Rack::Attack "admin/member_lookup/ip"). An unknown identifier and an account that can't be
      # shown (closed, or never finished signing up) get the same plain "No member found", so the
      # box can't be used to find out who is a member. Answers are never cached.
      #
      #   POST /api/v1/admin/members/lookup          exactly one of { phone } { member_code } { pickup_code }
      #   GET  /api/v1/admin/members/:id             the member, and the first page of each list
      #   GET  /api/v1/admin/members/:id/ledger      ?before= the next page of points history
      #   GET  /api/v1/admin/members/:id/redemptions ?before= the next page of pickups and entries
      class MembersController < BaseController
        PERMISSION = "current.members".freeze
        LOOKUP_ACTION = "member.lookup".freeze
        LOOKUPS_PER_WINDOW = 30
        LOOKUP_WINDOW = 10.minutes
        IDENTIFIERS = %w[phone member_code pickup_code].freeze
        NOT_FOUND = "No member found. Check the number or code and try again.".freeze

        # Prepended, so the base controller's sign-in, deactivation and two-step refusals send
        # no-store as well.
        prepend_before_action :no_store
        before_action -> { require_permission!(PERMISSION, :view, message: "You don't have access to Rewards members.") }
        before_action :load_member!, except: :lookup

        def lookup
          method, raw = one_identifier
          return if performed?

          throttle!
          return if performed?

          account = find_account(method, raw)
          return if performed?

          AuditLog.record!(actor: current_staff_user, action: LOOKUP_ACTION, target_type: "ConsumerAccount",
                           target_id: account&.id || "none", metadata: { method: method, found: account.present? },
                           request_id: request.request_id)
          return render_not_found if account.nil?

          render json: { member: { id: AdminMemberHistory.token_for(account, current_staff_user) } }
        end

        def show
          history = AdminMemberHistory.new(@account)
          ledger, ledger_next = history.ledger_page
          redemptions, redemptions_next = history.redemptions_page
          render json: {
            member: history.summary(params[:id]),
            ledger: ledger, ledger_next: ledger_next,
            redemptions: redemptions, redemptions_next: redemptions_next
          }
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
          true
        end

        # Exactly one identifier, so a request can't try a phone and a code at once.
        def one_identifier
          given = IDENTIFIERS.select { |key| params[key].to_s.strip.present? }
          return [ given.first, params[given.first].to_s ] if given.size == 1

          render_invalid("Type a phone number, a member code or a pickup code.")
        end

        def find_account(method, raw)
          case method
          when "phone"
            phone = ConsumerPhone.normalize(raw)
            return render_invalid("Type the whole phone number, with the area code.") if phone.nil?

            ConsumerAccount.find_by(phone_e164: phone, status: "active")
          when "member_code"
            code = AdminMemberHistory.normalize_member_code(raw)
            return render_invalid("Type the whole member code, like CGR-7K3QXM2P9A.") if code.nil?

            ConsumerAccount.find_by(public_reference: code, status: "active")
          when "pickup_code"
            code = AdminMemberHistory.normalize_pickup_code(raw)
            return render_invalid("Type the whole pickup code, like CG-7K3QXM.") if code.nil?

            redemption = RewardRedemption.includes(:consumer_account).find_by(confirmation_code: code)
            account = redemption&.consumer_account
            account if account&.active?
          end
        end

        def throttle!
          recent = AuditLog.where(actor_staff_user_id: current_staff_user.id, action: LOOKUP_ACTION)
                           .where(created_at: LOOKUP_WINDOW.ago..).count
          return if recent < LOOKUPS_PER_WINDOW

          response.set_header("Retry-After", LOOKUP_WINDOW.to_i.to_s)
          render json: { error: "rate_limited", code: "lookup_limited",
                         message: "That's a lot of lookups in a few minutes. Wait about 10 minutes, then try again." },
                 status: :too_many_requests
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
