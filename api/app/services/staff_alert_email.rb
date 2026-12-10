# Routes and sends one staff alert email (slice N1a): the new inquiry and new application alerts,
# and the "Send a test" button on the Owner's "Who gets emails" screen. StaffAlertJob calls
# .deliver and records the Result in notification_deliveries.
#
# Who gets it, most specific match first (NotificationRecipient.tiers_for), then the island's
# contact email from the Islands screen:
#
#   new_inquiry      team + island, team + every island, every team + island, the island's contact
#                    email, then every team + every island (the default recipient)
#   new_application  island, every island, then the island's contact email
#
# Personal mail domains are skipped at every step (they never get customer or applicant alerts).
# Nobody left means a failed Result ("no_recipient", or "personal_address_only" when a personal
# address was the only one found). There is no fallback to a Shimizu address in production.
#
# Preview and EMAIL_DELIVERY_MODE=sandbox reroute every alert to the sandbox inbox
# (InquiryNotificationService.resolve_sandbox_email) with "[Test site]" in the subject.
class StaffAlertEmail
  DEFAULT_FROM_EMAIL = "Ambros Staff Admin <noreply@shimizu-technology.com>".freeze
  TEST_SITE_PREFIX = StaffInviteEmail::TEST_SITE_PREFIX
  TEST_SUBJECT = "Test email from Ambros Staff Admin".freeze

  # error_code: see NotificationDelivery::PROBLEM_WORDS. transient: worth another try later.
  Result = Data.define(:status, :error_code, :detail, :transient, :recipient_count, :sandboxed, :message_id) do
    def delivered? = status == "delivered"
  end
  Route = Data.define(:addresses, :skipped_personal)

  class << self
    # Tests replace the email service with a callable that receives the envelope. It may return
    # { status: "delivered" | "rejected_http_<code>" | "network_error", id: } or raise.
    attr_accessor :custom_sender

    def deliver(alert_kind, record, env: ENV)
      route = route_for(alert_kind, record)
      sandbox = InquiryNotificationService.preview_sandbox_mode?(env: env)
      if !sandbox && route.addresses.empty?
        return failure(route.skipped_personal ? "personal_address_only" : "no_recipient", sandboxed: false)
      end

      content = content_for(alert_kind, record, env: env)
      send_envelope(envelope(content, route.addresses, sandbox: sandbox, env: env),
                    recipient_count: route.addresses.size, sandbox: sandbox, env: env)
    rescue InquiryNotificationService::ConfigurationError => e
      failure("email_not_set_up", detail: e.message, sandboxed: true)
    end

    # The "Send a test" button: one short email to one recipient row's address (rerouted on the
    # test site like everything else).
    def send_test(recipient, env: ENV)
      sandbox = InquiryNotificationService.preview_sandbox_mode?(env: env)
      content = {
        subject: TEST_SUBJECT,
        lines: [
          "This is a test from the \"Who gets emails\" screen in Ambros Staff Admin.",
          "",
          "This address gets an email when #{describe(recipient)}.",
          "",
          "You don't need to do anything."
        ]
      }
      send_envelope(envelope(content, [ recipient.email ], sandbox: sandbox, env: env),
                    recipient_count: 1, sandbox: sandbox, env: env)
    rescue InquiryNotificationService::ConfigurationError => e
      failure("email_not_set_up", detail: e.message, sandboxed: true)
    end

    # "a customer sends a website inquiry for Sales & New Accounts on Guam"
    def describe(recipient)
      island = recipient.branch ? "on #{recipient.branch.name}" : "on any island"
      if recipient.alert_kind == "new_inquiry"
        team = recipient.team ? "for #{Inquiry::TEAM_LABELS.fetch(recipient.team)}" : "for any team"
        "a customer sends a website inquiry #{team} #{island}"
      else
        "someone applies for a job #{island}"
      end
    end

    def route_for(alert_kind, record)
      branch = record.branch
      team = alert_kind == "new_inquiry" ? record.assigned_team : nil
      tiers = NotificationRecipient.tiers_for(alert_kind, branch_id: branch&.id, team: team)
      island = [ branch&.contact_email.to_s.strip.downcase.presence ].compact
      # Inquiries: the island's email sits before the every-team, every-island default.
      tiers = alert_kind == "new_inquiry" ? [ *tiers[0..-2], island, tiers.last ] : [ *tiers, island ]

      skipped = false
      tiers.each do |addresses|
        personal, work = addresses.uniq.partition { |a| NotificationRecipient.personal_domain?(a) }
        skipped ||= personal.any?
        return Route.new(addresses: work, skipped_personal: skipped) if work.any?
      end
      Route.new(addresses: [], skipped_personal: skipped)
    end

    private

    def content_for(alert_kind, record, env:)
      case alert_kind
      when "new_inquiry" then InquiryNotificationService.content(record, env: env)
      when "new_application" then CareersNotificationService.content(record, env: env)
      else raise ArgumentError, "unknown alert kind #{alert_kind}"
      end
    end

    def envelope(content, addresses, sandbox:, env:)
      lines = content[:lines]
      if sandbox
        intended = addresses.any? ? "On the live site this would go to: #{addresses.join(', ')}" :
                                    "On the live site nobody is set up to get this email yet."
        lines = [ "This email is from the test site, so it came to the test inbox.", intended, "", *lines ]
      end
      {
        from: env["RESEND_FROM_EMAIL"].to_s.strip.presence || DEFAULT_FROM_EMAIL,
        to: sandbox ? [ InquiryNotificationService.resolve_sandbox_email(env: env) ] : addresses,
        subject: sandbox ? "#{TEST_SITE_PREFIX}#{content[:subject]}" : content[:subject],
        text: lines.join("\n")
      }
    end

    def send_envelope(envelope, recipient_count:, sandbox:, env:)
      status, message_id =
        if custom_sender.respond_to?(:call)
          call_custom_sender(envelope)
        else
          api_key = env["RESEND_API_KEY"].to_s.strip
          return failure("email_not_set_up", detail: "RESEND_API_KEY unset", sandboxed: sandbox) if api_key.empty?

          response = ResendEmailClient.post(envelope: envelope, api_key: api_key)
          [ response.status, response.message_id ]
        end
      classify(status, message_id: message_id, recipient_count: recipient_count, sandbox: sandbox)
    end

    def call_custom_sender(envelope)
      out = custom_sender.call(envelope)
      out.is_a?(Hash) ? [ out[:status].to_s.presence || "delivered", out[:id] ] : [ "delivered", nil ]
    rescue *ResendEmailClient::NETWORK_ERRORS
      [ "network_error", nil ]
    end

    # 429 and 5xx are the email service being busy or down: try again later. Any other refusal
    # (bad address, bad sender) will not fix itself.
    def classify(status, message_id:, recipient_count:, sandbox:)
      if status == "delivered"
        return Result.new(status: "delivered", error_code: nil, detail: nil, transient: false,
                          recipient_count: recipient_count, sandboxed: sandbox, message_id: message_id)
      end

      code = status.to_s[/\Arejected_http_(\d+)\z/, 1].to_i
      transient = status == "network_error" || code == 429 || code >= 500
      failure(transient ? "provider_unavailable" : "provider_rejected", detail: status, transient: transient,
                                                                           sandboxed: sandbox)
    end

    def failure(code, detail: nil, transient: false, sandboxed: false)
      Result.new(status: "failed", error_code: code, detail: detail, transient: transient,
                 recipient_count: 0, sandboxed: sandboxed, message_id: nil)
    end
  end
end
