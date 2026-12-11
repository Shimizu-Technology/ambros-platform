# The "new website inquiry" staff alert: its words and link (slice N1a), plus the shared sandbox
# rules every transactional email reads (preview_sandbox_mode?, resolve_sandbox_email).
#
# Who gets it and how it is sent live in NotificationRecipient and StaffAlertEmail; the send runs
# in StaffAlertJob with retries. In production there is no fallback to a Shimizu address: an
# inquiry nobody is set up to get is recorded as failed and shown on the Owner's Overview.
#
# No customer details go in the email (no name, contact details or message): only the reference,
# the topic, the team, the island and a link that opens the inquiry in the staff admin.
class InquiryNotificationService
  class ConfigurationError < StandardError; end

  # The sandbox inbox for preview and EMAIL_DELIVERY_MODE=sandbox. Never used in live production.
  DEFAULT_SANDBOX_EMAIL = "admin@shimizu-technology.com".freeze
  SANDBOX_ALLOWED_DOMAIN = "shimizu-technology.com".freeze
  DEFAULT_FROM_EMAIL = "noreply@shimizu-technology.com".freeze
  DEFAULT_ADMIN_APP_URL = "https://admin-ambros.shimizu-technology.com".freeze

  class << self
    def preview_sandbox_mode?(env: ENV)
      mode = PlatformMode.current(env: env)
      email_mode = env["EMAIL_DELIVERY_MODE"].to_s.strip
      return true if mode == "preview" || email_mode == "sandbox"
      return false if mode == "production" && email_mode == "live"

      mode != "production"
    end

    def resolve_sandbox_email(env: ENV)
      candidate = env["PREVIEW_SANDBOX_EMAIL"].to_s.strip.presence ||
                  env["EMAIL_SANDBOX_TO"].to_s.strip.presence ||
                  DEFAULT_SANDBOX_EMAIL

      validate_safe_recipient!(candidate)
      validate_sandbox_domain!(candidate)
      candidate
    end

    def admin_url(env: ENV)
      (env["ADMIN_APP_URL"].to_s.strip.presence || DEFAULT_ADMIN_APP_URL).chomp("/")
    end

    # The deep link the email (and the Owner's problem list) opens.
    def inquiry_url(inquiry, env: ENV)
      "#{admin_url(env: env)}/?section=inquiries&inquiry=#{inquiry.id}"
    end

    # { subject:, lines: } in plain words. StaffAlertEmail adds the test-site notes.
    def content(inquiry, env: ENV)
      branch = inquiry.branch
      lines = [
        "A customer sent a message from the Ambros website.",
        "",
        "What it's about: #{inquiry.kind_label}",
        "Team: #{inquiry.assigned_team_label}",
        "Island: #{branch.name}",
        "Reference: #{inquiry.public_reference}"
      ]
      if inquiry.kind == "bulk_event"
        lines << "They confirmed the guests are 21 or older: #{inquiry.attested_21_plus? ? 'Yes' : 'No'}"
      end
      if inquiry.kind == "sponsorship"
        lines << if inquiry.is_individual_team_request?
          "Sponsorship for: one sports team (not a league or big event)"
        else
          "Sponsorship for: a league or big community event"
        end
      end
      lines.push(
        "",
        "Open this inquiry:",
        inquiry_url(inquiry, env: env),
        "",
        "To keep the customer's details private, their name, email, phone and message aren't in this email. " \
        "Open the link and sign in to see them."
      )

      {
        subject: "New website inquiry for #{inquiry.assigned_team_label}, #{branch.name} (#{inquiry.public_reference})",
        lines: lines
      }
    end

    # The "an inquiry was given to you" email (slice I1). Same privacy rule as above: no customer
    # name, contact details or message, only the reference, topic, team, island and the link.
    def assigned_content(inquiry, env: ENV)
      branch = inquiry.branch
      {
        subject: "An inquiry was given to you: #{inquiry.kind_label}, #{branch.name} (#{inquiry.public_reference})",
        lines: [
          "A website inquiry was given to you in Ambros Staff Admin.",
          "",
          "What it's about: #{inquiry.kind_label}",
          "Team: #{inquiry.assigned_team_label}",
          "Island: #{branch.name}",
          "Reference: #{inquiry.public_reference}",
          "",
          "Open this inquiry:",
          inquiry_url(inquiry, env: env),
          "",
          "To keep the customer's details private, their name, email, phone and message aren't in this email. " \
          "Open the link and sign in to see them."
        ]
      }
    end

    private

    def validate_safe_recipient!(address)
      unless PlatformMode::SIMPLE_EMAIL_REGEX.match?(address)
        raise ConfigurationError, "Notification recipient is not a valid email address."
      end

      domain = address.split("@", 2).last.to_s.downcase
      if PlatformMode::PERSONAL_EMAIL_DOMAINS.include?(domain)
        raise ConfigurationError, "Notification recipient must not use a personal/consumer email domain (#{domain})."
      end
    end

    def validate_sandbox_domain!(address)
      domain = address.split("@", 2).last.to_s.downcase
      return if domain == SANDBOX_ALLOWED_DOMAIN

      raise ConfigurationError,
            "Preview sandbox recipient must use the @#{SANDBOX_ALLOWED_DOMAIN} domain (got #{domain})."
    end
  end
end
