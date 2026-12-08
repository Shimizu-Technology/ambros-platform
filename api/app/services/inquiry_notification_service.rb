require "json"
require "net/http"
require "uri"

class InquiryNotificationService
  class ConfigurationError < StandardError; end

  Result = Data.define(:delivered, :sandbox_rerouted, :to, :from, :subject, :status, :message_id)

  RESEND_ENDPOINT = "https://api.resend.com/emails".freeze
  DEFAULT_SANDBOX_EMAIL = "admin@shimizu-technology.com".freeze
  SANDBOX_ALLOWED_DOMAIN = "shimizu-technology.com".freeze
  DEFAULT_FROM_EMAIL = "noreply@shimizu-technology.com".freeze
  DEFAULT_ADMIN_APP_URL = "https://admin-ambros.shimizu-technology.com".freeze

  class << self
    attr_accessor :custom_sender

    def deliver(inquiry, env: ENV)
      envelope = build_envelope(inquiry, env: env)

      if custom_sender.respond_to?(:call)
        sender_result = custom_sender.call(envelope)
        return Result.new(
          delivered: sender_result.is_a?(Hash) ? sender_result.fetch(:delivered, true) : true,
          sandbox_rerouted: envelope[:sandbox_rerouted],
          to: envelope[:to],
          from: envelope[:from],
          subject: envelope[:subject],
          status: sender_result.is_a?(Hash) ? sender_result[:status].to_s.presence || "delivered" : "delivered",
          message_id: sender_result.is_a?(Hash) ? sender_result[:id] : nil
        )
      end

      api_key = env["RESEND_API_KEY"].to_s.strip
      if api_key.empty?
        Rails.logger.info(
          "[InquiryNotificationService] Skipping Resend dispatch (RESEND_API_KEY unset) " \
          "reference=#{inquiry.public_reference} sandbox=#{envelope[:sandbox_rerouted]}"
        )
        return Result.new(
          delivered: false,
          sandbox_rerouted: envelope[:sandbox_rerouted],
          to: envelope[:to],
          from: envelope[:from],
          subject: envelope[:subject],
          status: "skipped_unconfigured",
          message_id: nil
        )
      end

      dispatch_via_resend(envelope: envelope, api_key: api_key, reference: inquiry.public_reference)
    end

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

    def build_envelope(inquiry, env: ENV)
      sandbox = preview_sandbox_mode?(env: env)
      branch = inquiry.branch
      intended_to = intended_production_recipient(inquiry, env: env)
      recipient = sandbox ? resolve_sandbox_email(env: env) : resolve_live_recipient(intended_to)

      from_email = env["RESEND_FROM_EMAIL"].to_s.strip.presence || DEFAULT_FROM_EMAIL
      base_subject = "New #{inquiry.kind_label} Inquiry (#{inquiry.public_reference}) — #{branch.name}"
      subject = sandbox ? "[PREVIEW SANDBOX] #{base_subject}" : base_subject

      admin_url = env["ADMIN_APP_URL"].to_s.strip.presence || DEFAULT_ADMIN_APP_URL

      lines = [
        sandbox ? "PREVIEW SANDBOX ALERT — Rerouted from live Ambros routing." : "New Ambros Inc. Inquiry Received",
        "",
        "Reference: #{inquiry.public_reference}",
        "Door: #{inquiry.kind_label} (#{inquiry.kind})",
        "Routed Team: #{inquiry.assigned_team_label} (#{inquiry.assigned_team})",
        "Oceania Branch: #{branch.name} (#{branch.slug})"
      ]

      if inquiry.kind == "bulk_event"
        lines << "21+ Attestation Confirmed: #{inquiry.attested_21_plus? ? 'Yes' : 'No'}"
      end

      if inquiry.kind == "sponsorship"
        scope_label = inquiry.is_individual_team_request? ? "Individual Team Request (Flagged)" : "League / Major Community Event"
        lines << "Sponsorship Scope: #{scope_label}"
      end

      if sandbox && intended_to.present?
        lines << "Intended Production Recipient: #{intended_to}"
      end

      lines << ""
      lines << "Review encrypted contact details and update status in Ambros Staff Admin:"
      lines << admin_url

      {
        from: from_email,
        to: [ recipient ],
        subject: subject,
        text: lines.join("\n"),
        sandbox_rerouted: sandbox
      }
    end

    private

    def intended_production_recipient(inquiry, env:)
      team_env_key = "INQUIRY_ALERT_EMAIL_#{inquiry.assigned_team.to_s.upcase}"
      env[team_env_key].to_s.strip.presence ||
        inquiry.branch&.contact_email.to_s.strip.presence ||
        env["INQUIRY_DEFAULT_ALERT_EMAIL"].to_s.strip.presence
    end

    def resolve_live_recipient(intended_to)
      recipient = intended_to.to_s.strip.presence || DEFAULT_SANDBOX_EMAIL
      validate_safe_recipient!(recipient)
      recipient
    end

    def validate_safe_recipient!(address)
      unless PlatformMode::SIMPLE_EMAIL_REGEX.match?(address)
        raise ConfigurationError, "Inquiry notification recipient is not a valid email address."
      end

      domain = address.split("@", 2).last.to_s.downcase
      if PlatformMode::PERSONAL_EMAIL_DOMAINS.include?(domain)
        raise ConfigurationError, "Inquiry notification recipient must not use a personal/consumer email domain (#{domain})."
      end
    end

    def validate_sandbox_domain!(address)
      domain = address.split("@", 2).last.to_s.downcase
      return if domain == SANDBOX_ALLOWED_DOMAIN

      raise ConfigurationError,
            "Preview sandbox recipient must use the @#{SANDBOX_ALLOWED_DOMAIN} domain (got #{domain})."
    end

    def dispatch_via_resend(envelope:, api_key:, reference:)
      uri = URI.parse(RESEND_ENDPOINT)
      http = Net::HTTP.new(uri.host, uri.port)
      http.use_ssl = (uri.scheme == "https")
      http.open_timeout = 5
      http.read_timeout = 10

      request = Net::HTTP::Post.new(uri.request_uri)
      request["Authorization"] = "Bearer #{api_key}"
      request["Content-Type"] = "application/json"
      request.body = JSON.generate(
        from: envelope[:from],
        to: envelope[:to],
        subject: envelope[:subject],
        text: envelope[:text]
      )

      response = http.request(request)
      parsed = parse_json(response.body)

      if response.is_a?(Net::HTTPSuccess)
        Result.new(
          delivered: true,
          sandbox_rerouted: envelope[:sandbox_rerouted],
          to: envelope[:to],
          from: envelope[:from],
          subject: envelope[:subject],
          status: "delivered",
          message_id: parsed["id"]&.to_s.presence
        )
      else
        Rails.logger.warn(
          "[InquiryNotificationService] Resend rejected alert for reference=#{reference} HTTP #{response.code}"
        )
        Result.new(
          delivered: false,
          sandbox_rerouted: envelope[:sandbox_rerouted],
          to: envelope[:to],
          from: envelope[:from],
          subject: envelope[:subject],
          status: "rejected_http_#{response.code}",
          message_id: nil
        )
      end
    rescue SocketError, Timeout::Error, IOError,
           Errno::ECONNREFUSED, Errno::ECONNRESET, Errno::EHOSTUNREACH, Errno::ENETUNREACH,
           EOFError, Net::HTTPBadResponse, OpenSSL::SSL::SSLError => e
      Rails.logger.warn(
        "[InquiryNotificationService] Unable to reach Resend for reference=#{reference}: #{e.class}"
      )
      Result.new(
        delivered: false,
        sandbox_rerouted: envelope[:sandbox_rerouted],
        to: envelope[:to],
        from: envelope[:from],
        subject: envelope[:subject],
        status: "network_error",
        message_id: nil
      )
    end

    def parse_json(body)
      return {} if body.blank?

      JSON.parse(body)
    rescue JSON::ParserError
      {}
    end
  end
end
