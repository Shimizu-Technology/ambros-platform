module Api
  module V1
    module Admin
      # The Owner's "Who gets emails" screen (slice N1a). Owner-only, fixed in code like Staff and
      # Roles: no permission can grant it.
      #
      #   GET    /admin/notification_recipients           recipients, the choices, recent problems
      #   POST   /admin/notification_recipients           { alert_kind, team, branch_id, email }
      #   DELETE /admin/notification_recipients/:id
      #   POST   /admin/notification_recipients/:id/send_test  sends one test email now
      #
      # Adding and removing are in the Activity log, without the address (the log stores no email
      # addresses).
      class NotificationRecipientsController < BaseController
        before_action :require_owner!
        before_action :load_recipient, only: %i[destroy send_test]

        # Why each island's emails go where they do, in the "Where emails go now" table.
        SOURCE_WORDS = {
          team_island: "Set for this team on this island",
          team_every_island: "Set for this team on every island",
          every_team_island: "Set for every team on this island",
          island_contact: "The island's contact email (from the Islands screen)",
          every_team_every_island: "Set for every team on every island",
          island: "Set for this island",
          every_island: "Set for every island",
          nobody: "Nobody, so this email won't be sent"
        }.freeze
        NOBODY_PERSONAL_WORDS =
          "Nobody: the only address found is a personal one (like Gmail), so this email won't be sent".freeze

        def index
          response.headers["Cache-Control"] = "no-store"
          now = Time.current
          branches = Branch.active.ordered.to_a
          recipients = NotificationRecipient.includes(:branch).order(:alert_kind, :created_at).to_a
          render json: {
            recipients: recipients.map(&:admin_payload),
            branches: branches.map { |b| { id: b.id, name: b.name } },
            routes: routes(branches, recipients),
            teams: Inquiry::ROUTING_LABELS.map { |key, label| { key: key, label: label } },
            problems: NotificationDelivery.needing_attention(now).includes(:branch).order(created_at: :desc)
                                          .limit(NotificationDelivery::PROBLEM_LIST_LIMIT).map { |d| d.problem_payload(now) },
            last_delivered_at: last_delivered_at,
            test_site: InquiryNotificationService.preview_sandbox_mode?
          }
        end

        def create
          recipient = NotificationRecipient.new(
            alert_kind: params[:alert_kind],
            team: params[:alert_kind] == "new_inquiry" ? params[:team] : nil,
            branch_id: parse_branch_id,
            email: params[:email],
            created_by_staff_user: current_staff_user
          )
          return if performed?

          if NotificationRecipient.for_kind(recipient.alert_kind).count >= NotificationRecipient::MAX_PER_KIND
            return render_invalid("That's the most people this email can go to. Remove someone first.")
          end
          saved = NotificationRecipient.transaction do
            next false unless recipient.save

            audit!("notification_recipient.added", recipient)
            true
          end
          return render_invalid(recipient.errors.full_messages.to_sentence, recipient.errors.messages) unless saved

          render json: { recipient: recipient.admin_payload }, status: :created
        rescue ActiveRecord::RecordNotUnique
          # Two saves of the same address at once: the unique index caught the second.
          render_invalid("That email already gets this alert.", { email: [ "already gets this alert" ] })
        end

        def destroy
          NotificationRecipient.transaction do
            @recipient.destroy!
            audit!("notification_recipient.removed", @recipient)
          end
          head :no_content
        end

        # Throttled in config/initializers/rack_attack.rb (admin/notification_test/ip).
        def send_test
          result = StaffAlertEmail.send_test(@recipient)
          audit!("notification_recipient.test_sent", @recipient, sent: result.delivered?)
          if result.delivered?
            render json: { sent: true, test_site: result.sandboxed }
          else
            render json: {
              error: "test_not_sent", code: "test_not_sent",
              message: NotificationDelivery::PROBLEM_WORDS.fetch(result.error_code, NotificationDelivery::PROBLEM_WORDS["unexpected"])
            }, status: :bad_gateway
          end
        end

        private

        def load_recipient
          @recipient = NotificationRecipient.includes(:branch).find_by(id: params[:id])
          return if @recipient

          render json: { error: "not_found", code: "recipient_not_found", message: "That person isn't on the list any more." },
                 status: :not_found
        end

        def parse_branch_id
          raw = params[:branch_id]
          return nil if raw.blank?

          id = Integer(raw.to_s, exception: false)
          return id if id && Branch.exists?(id: id)

          render_invalid("Choose an island from the list.", { branch_id: [ "isn't an island" ] })
          nil
        end

        # The newest delivered alert per kind, so the screen can say "Last sent 2 hours ago".
        def last_delivered_at
          NotificationDelivery.where(status: "delivered").group(:alert_kind).maximum(:delivered_at)
                              .transform_values { |t| t&.iso8601 }
        end

        # One row per active island per alert: who the next email would go to and why, from the
        # same StaffAlertEmail.route the job uses. Inquiries group the teams that share a route.
        def routes(branches, recipients)
          by_kind = recipients.group_by(&:alert_kind)
          NotificationRecipient::ALERT_KINDS.index_with do |kind|
            rows = by_kind.fetch(kind, [])
            teams = kind == "new_inquiry" ? Inquiry::ROUTING_LABELS.keys : [ nil ]
            branches.map do |branch|
              groups = teams.group_by { |team| route_key(StaffAlertEmail.route(kind, branch: branch, team: team, rows: rows)) }
              {
                branch_id: branch.id,
                branch_name: branch.name,
                groups: groups.map do |(addresses, source, skipped), group_teams|
                  {
                    teams: group_teams.size == teams.size ? [] : group_teams.map { |t| Inquiry::ROUTING_LABELS.fetch(t) },
                    addresses: addresses,
                    source: source,
                    reason: source == :nobody && skipped ? NOBODY_PERSONAL_WORDS : SOURCE_WORDS.fetch(source)
                  }
                end
              }
            end
          end
        end

        # Teams share a row when they route the same way. Skipped personal addresses only change
        # the words when nobody is left, so only then do they split a group.
        def route_key(route)
          [ route.addresses.sort, route.source, route.source == :nobody && route.skipped_personal ]
        end

        def audit!(action, recipient, extra = {})
          AuditLog.record!(
            actor: current_staff_user,
            action: action,
            target_type: "NotificationRecipient",
            target_id: recipient.id,
            metadata: { alert_kind: recipient.alert_kind, team: recipient.team, branch_id: recipient.branch_id,
                        branch_slug: recipient.branch&.slug }.merge(extra),
            request_id: request.request_id
          )
        end

        def render_invalid(message, details = {})
          render json: { error: "validation_failed", code: "validation_failed", message: message, details: details },
                 status: :unprocessable_content
        end
      end
    end
  end
end
