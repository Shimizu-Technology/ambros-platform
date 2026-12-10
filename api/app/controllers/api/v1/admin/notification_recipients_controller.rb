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

        def index
          response.headers["Cache-Control"] = "no-store"
          now = Time.current
          render json: {
            recipients: NotificationRecipient.includes(:branch).order(:alert_kind, :created_at).map(&:admin_payload),
            branches: Branch.order(:name).map { |b| { id: b.id, name: b.name, has_contact_email: b.contact_email.present? } },
            teams: Inquiry::TEAM_LABELS.map { |key, label| { key: key, label: label } },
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
          return render_invalid(recipient.errors.full_messages.to_sentence, recipient.errors.messages) unless recipient.save

          audit!("notification_recipient.added", recipient)
          render json: { recipient: recipient.admin_payload }, status: :created
        end

        def destroy
          @recipient.destroy!
          audit!("notification_recipient.removed", @recipient)
          head :no_content
        end

        def send_test
          result = StaffAlertEmail.send_test(@recipient)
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

        def audit!(action, recipient)
          AuditLog.record!(
            actor: current_staff_user,
            action: action,
            target_type: "NotificationRecipient",
            target_id: recipient.id,
            metadata: { alert_kind: recipient.alert_kind, team: recipient.team, branch_id: recipient.branch_id,
                        branch_slug: recipient.branch&.slug },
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
