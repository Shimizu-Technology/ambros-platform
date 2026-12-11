# Routes and sends one staff alert email (slice N1a): the new inquiry and new application alerts,
# and the "Send a test" button on the Owner's "Who gets emails" screen. StaffAlertJob calls
# .deliver and records the Result in notification_deliveries.
#
# Who gets it: the first step below that has a usable address wins (TIERS). The order is the one
# production already used before this table existed, so nothing changes at deploy:
#
#   new_inquiry      team + island, team + every island, every team + island, the island's contact
#                    email (Islands screen), then every team + every island (the default)
#   new_application  island, every island, then the island's contact email
#   inquiry_assigned the staff member the inquiry was given to (slice I1; see .assignee_route)
#   drawing_winner   the winner's own Rewards account email (slice D1; see .member_route). A member
#                    may use any mail domain. On the test site the copy never names the address.
#   email_confirmation, notify_me
#                    the member's own email too (slice N3): the "Confirm your email" link, and the
#                    Notify me email with its List-Unsubscribe headers.
#
# The "Where emails go now" table on the Owner's screen is built from .route, so it is this
# routing, not a description of it.
#
# Skipped at every step: personal mail domains (they never get customer or applicant alerts) and
# anything that isn't a well-formed address. Nobody left means a failed Result ("no_recipient",
# or "personal_address_only" when a personal address was the only one found). There is no
# fallback to a Shimizu address in production.
#
# Preview and EMAIL_DELIVERY_MODE=sandbox reroute every alert to the sandbox inbox
# (InquiryNotificationService.resolve_sandbox_email) with "[Test site]" in the subject.
class StaffAlertEmail
  DEFAULT_FROM_EMAIL = "Ambros Staff Admin <noreply@shimizu-technology.com>".freeze
  # Slice N3: every email to a member (drawing win, confirm link, Notify me) comes from Current
  # Guam, never "Ambros Staff Admin". MEMBER_EMAIL_FROM sets it; production gets the real Current
  # Guam address at switch-over.
  DEFAULT_MEMBER_FROM_EMAIL = "Current Guam <noreply@shimizu-technology.com>".freeze
  TEST_SITE_PREFIX = StaffInviteEmail::TEST_SITE_PREFIX
  TEST_SUBJECT = "Test email from Ambros Staff Admin".freeze

  # [source, team?, island?] in the order they are tried. :island_contact is the island's own
  # contact email; the others are notification_recipients rows (true = that team / that island,
  # false = "every").
  TIERS = {
    "new_inquiry" => [
      [ :team_island, true, true ], [ :team_every_island, true, false ], [ :every_team_island, false, true ],
      [ :island_contact, nil, nil ], [ :every_team_every_island, false, false ]
    ],
    "new_application" => [ [ :island, false, true ], [ :every_island, false, false ], [ :island_contact, nil, nil ] ]
  }.freeze

  # error_code: see NotificationDelivery::PROBLEM_WORDS. transient: worth another try later.
  Result = Data.define(:status, :error_code, :detail, :transient, :recipient_count, :sandboxed, :message_id) do
    def delivered? = status == "delivered"
  end
  # source: the TIERS key that won, or :nobody.
  Route = Data.define(:addresses, :source, :skipped_personal)

  class << self
    # Tests replace the email service with a callable that receives the envelope. It may return
    # { status: "delivered" | "rejected_http_<code>" | "network_error", id: } or raise.
    attr_accessor :custom_sender

    # idempotency_scope: the start of Resend's Idempotency-Key (StaffAlertJob passes
    # "staff-alert-<mode>-<delivery id>"). A digest of what is sent (to, subject, text) is added, so
    # a retry of the same email reuses the key and can't send it twice, while changed content (or
    # a delivery id reused after a database reset) gets a new key.
    # link_token: the delivery's own confirm or unsubscribe token (NotificationDelivery#link_token!),
    # so a retry sends the same link and the same bytes.
    def deliver(alert_kind, record, env: ENV, idempotency_scope: nil, link_token: nil)
      route = route_for(alert_kind, record)
      sandbox = InquiryNotificationService.preview_sandbox_mode?(env: env)
      return failure("assignee_gone", sandboxed: sandbox) if route.source == :assignee_gone
      if !sandbox && route.addresses.empty?
        code = if alert_kind == "inquiry_assigned"
          route.skipped_personal ? "assignee_personal_address" : "assignee_bad_address"
        else
          route.skipped_personal ? "personal_address_only" : "no_recipient"
        end
        return failure(code, sandboxed: false)
      end

      content = content_for(alert_kind, record, env: env, link_token: link_token)
      mail = envelope(content, route.addresses, sandbox: sandbox, env: env,
                                                member: NotificationDelivery::MEMBER_KINDS.include?(alert_kind))
      mail[:idempotency_key] = idempotency_key(idempotency_scope, mail) if idempotency_scope
      send_envelope(mail, recipient_count: sandbox ? 1 : route.addresses.size, sandbox: sandbox, env: env)
    rescue InquiryNotificationService::ConfigurationError => e
      failure("email_not_set_up", detail: e.message, sandboxed: true)
    end

    # Slice N4: a campaign email (or a campaign's test send to a staff member) built by the caller,
    # through the same sandbox rerouting, sender address and Resend classification as every other
    # member email. content: { subject:, text:, html:, headers: }. A member's own address is never
    # written into the test-inbox copy.
    def deliver_content(content, addresses, env: ENV, member: true, idempotency_scope: nil)
      sandbox = InquiryNotificationService.preview_sandbox_mode?(env: env)
      addresses = Array(addresses).map { |a| a.to_s.strip.downcase }.select { |a| PlatformMode::SIMPLE_EMAIL_REGEX.match?(a) }
      return failure("no_recipient", sandboxed: false) if !sandbox && addresses.empty?

      lines = content[:text].to_s.split("\n", -1)
      mail = envelope(content.merge(lines: lines), addresses, sandbox: sandbox, env: env, member: member)
      mail[:idempotency_key] = idempotency_key(idempotency_scope, mail) if idempotency_scope
      send_envelope(mail, recipient_count: sandbox ? 1 : addresses.size, sandbox: sandbox, env: env)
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
      return assignee_route(record) if alert_kind == "inquiry_assigned"
      return member_route(record) if NotificationDelivery::MEMBER_KINDS.include?(alert_kind)

      route(alert_kind, branch: record.branch, team: alert_kind == "new_inquiry" ? record.assigned_team : nil)
    end

    # inquiry_assigned goes to whoever has the inquiry when the job runs (so a quick hand-over
    # emails the new person), at their own sign-in address. A personal address is skipped like
    # everywhere else. Nobody has it any more (or they were switched off): :assignee_gone.
    def assignee_route(inquiry)
      staff = inquiry.assigned_to_staff_user
      return Route.new(addresses: [], source: :assignee_gone, skipped_personal: false) if staff.nil? || !staff.active?

      address = staff.email.to_s.strip.downcase
      return Route.new(addresses: [], source: :assignee, skipped_personal: false) unless PlatformMode::SIMPLE_EMAIL_REGEX.match?(address)
      if NotificationRecipient.personal_domain?(address)
        return Route.new(addresses: [], source: :assignee, skipped_personal: true)
      end

      Route.new(addresses: [ address ], source: :assignee, skipped_personal: false)
    end

    # record: the drawing win or notify interest (their consumer_account), or the account itself.
    def member_route(record)
      account = record.is_a?(ConsumerAccount) ? record : record.consumer_account
      address = account&.email.to_s.strip.downcase
      addresses = PlatformMode::SIMPLE_EMAIL_REGEX.match?(address) ? [ address ] : []
      Route.new(addresses: addresses, source: :member, skipped_personal: false)
    end

    # rows: the kind's notification_recipients, preloaded when routing many islands at once.
    def route(alert_kind, branch:, team: nil, rows: nil)
      rows ||= NotificationRecipient.for_kind(alert_kind).to_a
      skipped = false
      TIERS.fetch(alert_kind).each do |source, by_team, by_island|
        addresses =
          if source == :island_contact
            [ branch&.contact_email.to_s.strip.downcase.presence ].compact
          else
            rows.select do |r|
              r.team == (by_team ? team : nil) && r.branch_id == (by_island ? branch&.id : nil)
            end.map(&:email)
          end
        addresses = addresses.uniq.select { |a| PlatformMode::SIMPLE_EMAIL_REGEX.match?(a) }
        personal, work = addresses.partition { |a| NotificationRecipient.personal_domain?(a) }
        skipped ||= personal.any?
        # Sorted so a retry builds the same recipient list, and so the same idempotency key.
        return Route.new(addresses: work.sort, source: source, skipped_personal: skipped) if work.any?
      end
      Route.new(addresses: [], source: :nobody, skipped_personal: skipped)
    end

    def idempotency_key(scope, mail)
      digest = Digest::SHA256.hexdigest(JSON.generate(mail.slice(:from, :to, :subject, :text)))
      "#{scope}-#{digest[0, 12]}"
    end

    private

    def content_for(alert_kind, record, env:, link_token:)
      case alert_kind
      when "new_inquiry" then InquiryNotificationService.content(record, env: env)
      when "new_application" then CareersNotificationService.content(record, env: env)
      when "inquiry_assigned" then InquiryNotificationService.assigned_content(record, env: env)
      when "drawing_winner" then RewardDrawingNotice.email_content(record)
      when "email_confirmation" then EmailConfirmation.email_content(token: link_token!(link_token), env: env)
      when "notify_me" then NotifyMeSender.email_content(record, unsubscribe_token: link_token!(link_token), env: env)
      else raise ArgumentError, "unknown alert kind #{alert_kind}"
      end
    end

    def link_token!(token)
      raise ArgumentError, "a member link email needs its delivery's link_token" if token.blank?

      token
    end

    # member: a member's email, so it comes from Current Guam and the test-inbox copy doesn't write
    # their address down.
    def envelope(content, addresses, sandbox:, env:, member: false)
      lines = content[:lines]
      if sandbox
        intended =
          if member then "On the live site this would go to the member's own email."
          elsif addresses.any? then "On the live site this would go to: #{addresses.join(', ')}"
          else "On the live site nobody is set up to get this email yet."
          end
        lines = [ "This email is from the test site, so it came to the test inbox.", intended, "", *lines ]
      end
      from = if member
        env["MEMBER_EMAIL_FROM"].to_s.strip.presence || DEFAULT_MEMBER_FROM_EMAIL
      else
        env["RESEND_FROM_EMAIL"].to_s.strip.presence || DEFAULT_FROM_EMAIL
      end
      {
        from: from,
        to: sandbox ? [ InquiryNotificationService.resolve_sandbox_email(env: env) ] : addresses,
        subject: sandbox ? "#{TEST_SITE_PREFIX}#{content[:subject]}" : content[:subject],
        text: lines.join("\n"),
        # Slice N4: a campaign's HTML, with the same test-site note on top.
        html: sandbox_html(content[:html], sandbox),
        # Slice N3: List-Unsubscribe on a marketing email.
        headers: content[:headers]
      }.compact
    end

    def sandbox_html(html, sandbox)
      return html if html.blank? || !sandbox

      note = '<p style="margin:0;padding:12px;background:#FFF4CC;font:14px sans-serif">' \
             "This email is from the test site, so it came to the test inbox.</p>"
      html.sub(/<body[^>]*>/) { |tag| "#{tag}#{note}" }
    end

    def send_envelope(envelope, recipient_count:, sandbox:, env:)
      status, message_id, error_name =
        if custom_sender.respond_to?(:call)
          call_custom_sender(envelope)
        else
          api_key = env["RESEND_API_KEY"].to_s.strip
          return failure("email_not_set_up", detail: "RESEND_API_KEY unset", sandboxed: sandbox) if api_key.empty?

          response = ResendEmailClient.post(envelope: envelope, api_key: api_key,
                                            idempotency_key: envelope[:idempotency_key])
          [ response.status, response.message_id, response.error_name ]
        end
      classify(status, message_id: message_id, error_name: error_name, recipient_count: recipient_count,
                       sandbox: sandbox)
    end

    def call_custom_sender(envelope)
      out = custom_sender.call(envelope)
      return [ "delivered", nil, nil ] unless out.is_a?(Hash)

      [ out[:status].to_s.presence || "delivered", out[:id], out[:error_name] ]
    rescue *ResendEmailClient::NETWORK_ERRORS
      [ "network_error", nil, nil ]
    end

    # 429 and 5xx are the email service being busy or down: try again later. A 409
    # concurrent_idempotent_requests means the same email is still being sent by an earlier try:
    # try again later too (the key makes that safe). A 409 invalid_idempotent_request means the key
    # was used for different content: it won't fix itself. Any other refusal won't either.
    def classify(status, message_id:, recipient_count:, sandbox:, error_name: nil)
      if status == "delivered"
        return Result.new(status: "delivered", error_code: nil, detail: nil, transient: false,
                          recipient_count: recipient_count, sandboxed: sandbox, message_id: message_id)
      end

      code = status.to_s[/\Arejected_http_(\d+)\z/, 1].to_i
      detail = [ status, error_name ].compact.join(" ")
      if code == 409 && error_name == "concurrent_idempotent_requests"
        return failure("provider_unavailable", detail: detail, transient: true, sandboxed: sandbox)
      end
      if code == 409 && error_name == "invalid_idempotent_request"
        return failure("idempotency_conflict", detail: detail, sandboxed: sandbox)
      end

      transient = status == "network_error" || code == 429 || code >= 500
      failure(transient ? "provider_unavailable" : "provider_rejected", detail: detail, transient: transient,
                                                                           sandboxed: sandbox)
    end

    def failure(code, detail: nil, transient: false, sandboxed: false)
      Result.new(status: "failed", error_code: code, detail: detail, transient: transient,
                 recipient_count: 0, sandboxed: sandboxed, message_id: nil)
    end
  end
end
