module Api
  module V1
    module Admin
      # Every Rewards member as a spreadsheet. Owner-only, fixed in code like Staff and Roles: it is
      # not a permission, so no role (edited, copied from Owner or scoped) can ever be given it.
      #
      #   GET /api/v1/admin/members/export.csv            phone numbers masked ("•••-•••-1234")
      #   GET /api/v1/admin/members/export.csv?phones=full  whole phone numbers, on purpose
      #
      # One row per member (active or paused): member code, phone, email confirmed, text and email
      # consent, points, joined and last activity. Never a date of birth (none is stored), an
      # email address, or a staff note. Each download is written to the activity log first, with
      # whether it had whole phone numbers. Each person gets LIMIT downloads in WINDOW, counted from
      # the activity log under a per-staff lock, so two tabs can't both take the last one. The rows
      # are streamed BATCH_SIZE members at a time, one query per batch.
      class MemberExportsController < BaseController
        LIMIT = 5
        WINDOW = 1.hour
        BATCH_SIZE = 500
        ACTION = "member.exported".freeze
        LOCK_NAMESPACE = "admin_member_export".freeze
        HEADERS = [
          "Member code", "Phone", "Email confirmed", "Texts OK", "Emails OK", "Account", "Points",
          "Joined (Guam)", "Last scan or redemption (Guam)"
        ].freeze
        COLUMNS = %w[
          id public_reference phone_e164 status email_verified_at sms_marketing_opt_in email_marketing_opt_in created_at
        ].freeze

        # Prepended, so the sign-in, two-step and Owner refusals send no-store as well.
        prepend_before_action :no_store
        before_action :require_owner_export!

        def show
          full_phones = params[:phones] == "full"
          members = ConsumerAccount.where(status: RewardsReport::MEMBER_STATUSES)
          return render_limited unless record_download(members, full_phones)

          stream_csv(members, full_phones)
        end

        private

        # False (nothing logged) once this person has used their downloads for the hour.
        def record_download(members, full_phones)
          ActiveRecord::Base.transaction do
            ConsumerAuthLock.acquire!(LOCK_NAMESPACE, current_staff_user.id)
            used = AuditLog.where(actor_staff_user_id: current_staff_user.id, action: ACTION, created_at: WINDOW.ago..).count
            next false if used >= LIMIT

            AuditLog.record!(actor: current_staff_user, action: ACTION, target_type: "ConsumerAccount", target_id: "export",
                             metadata: { row_count: members.count, whole_numbers: full_phones },
                             request_id: request.request_id)
            true
          end
        end

        def require_owner_export!
          return if current_ability.owner?

          render_auth_error(:forbidden, error: "forbidden", code: "owner_required",
                                        message: "Only an Owner can download the member list.")
        end

        def no_store
          response.cache_control.replace(no_store: true)
        end

        def render_limited
          response.set_header("Retry-After", WINDOW.to_i.to_s)
          render json: { error: "rate_limited", code: "rate_limited",
                         message: "You've downloaded the member list #{LIMIT} times in the last hour. Try again later." },
                 status: :too_many_requests
        end

        def stream_csv(members, full_phones)
          date = Time.current.in_time_zone(RewardRedemption::GUAM_TIMEZONE).to_date.iso8601
          response.headers["Content-Type"] = "text/csv; charset=utf-8"
          response.headers["Content-Disposition"] =
            ActionDispatch::Http::ContentDisposition.format(disposition: "attachment", filename: "rewards-members-#{date}.csv")
          response.headers["Cache-Control"] = "no-store"
          response.headers["X-Accel-Buffering"] = "no"
          response.headers.delete("Content-Length")
          self.response_body = Enumerator.new do |out|
            out << SpreadsheetCsv::BOM + SpreadsheetCsv.line(HEADERS)
            each_batch(members) { |batch| batch.each { |row| out << SpreadsheetCsv.line(csv_row(row, full_phones)) } }
          end
        end

        # By id, BATCH_SIZE at a time: the member columns plus the balance and the last scan or
        # redemption, in one query per batch.
        def each_batch(members)
          last_id = 0
          loop do
            batch = members.where("consumer_accounts.id > ?", last_id).order(:id).limit(BATCH_SIZE)
                           .select(*COLUMNS.map { |c| "consumer_accounts.#{c}" },
                                   "(SELECT COALESCE(SUM(l.delta_points), 0) FROM reward_ledger_entries l " \
                                   "WHERE l.consumer_account_id = consumer_accounts.id) AS points_balance",
                                   "(SELECT MAX(l.created_at) FROM reward_ledger_entries l " \
                                   "WHERE l.consumer_account_id = consumer_accounts.id " \
                                   "AND l.entry_kind IN ('qr_claim', 'legacy_code_claim', 'redemption')) AS last_activity_at").to_a
            break if batch.empty?

            yield batch
            last_id = batch.last.id
          end
        end

        def csv_row(member, full_phones)
          last_activity = member.attributes["last_activity_at"]
          [
            member.public_reference,
            full_phones ? whole_phone(member.phone_e164) : member.masked_phone,
            yes_no(member.email_verified_at.present?),
            yes_no(member.sms_marketing_opt_in),
            yes_no(member.email_marketing_opt_in),
            member.suspended? ? "Paused" : "Active",
            member.attributes["points_balance"].to_i,
            guam(member.created_at)&.to_date&.iso8601,
            guam(last_activity)&.strftime("%Y-%m-%d %H:%M")
          ]
        end

        def yes_no(value) = value ? "Yes" : "No"

        # "(671) 123-4567" style for a US or Guam number. A cell starting with "+" would be read as a
        # formula (and get SpreadsheetCsv's apostrophe), so only other countries keep their "+".
        def whole_phone(phone_e164)
          digits = phone_e164.to_s.delete_prefix("+1")
          return phone_e164 unless phone_e164.to_s.start_with?("+1") && digits.match?(/\A\d{10}\z/)

          "(#{digits[0, 3]}) #{digits[3, 3]}-#{digits[6, 4]}"
        end

        def guam(time)
          time&.in_time_zone(RewardRedemption::GUAM_TIMEZONE)
        end
      end
    end
  end
end
