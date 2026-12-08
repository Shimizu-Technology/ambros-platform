require "net/http"
require "json"
require "uri"

class CareersNotificationService
  RESEND_URI = URI("https://api.resend.com/emails").freeze
  ALLOWED_PREVIEW_SANDBOX_DOMAIN = "shimizu-technology.com".freeze
  DEFAULT_SANDBOX_EMAIL = "admin@shimizu-technology.com".freeze
  DEFAULT_FROM_EMAIL = "Ambros Careers <noreply@shimizu-technology.com>".freeze
  DEFAULT_ADMIN_BASE_URL = "https://admin-ambros.shimizu-technology.com".freeze

  class << self
    attr_accessor :delivery_adapter

    def notify_new_application(job_application, env: ENV)
      payload = build_no_pii_payload(job_application, env: env)

      if payload[:to].blank?
        Rails.logger.error(
          "[CareersNotificationService] Refusing HR alert for #{job_application.public_reference}: " \
          "missing or invalid recipient in #{PlatformMode.current(env: env)} mode " \
          "(branch=#{job_application.branch.slug}); will not silently fall back to Shimizu inbox."
        )
        return { delivered: false, reason: "recipient_unconfigured", recipient: nil, payload: payload }
      end

      if delivery_adapter
        delivery_adapter.call(payload)
        return { delivered: true, recipient: payload[:to], payload: payload }
      end

      api_key = env["RESEND_API_KEY"].to_s.strip
      if api_key.empty?
        return { delivered: false, reason: "resend_unconfigured", recipient: payload[:to], payload: payload }
      end

      send_via_resend!(api_key: api_key, payload: payload)
      { delivered: true, recipient: payload[:to], payload: payload }
    rescue StandardError => e
      Rails.logger.warn("[CareersNotificationService] Failed to send HR alert for #{job_application.public_reference}: #{e.class}")
      { delivered: false, reason: "delivery_error" }
    end

    # Strictly ZERO applicant PII in subject, text, or HTML body.
    def build_no_pii_payload(job_application, env: ENV)
      posting = job_application.job_posting
      branch = job_application.branch
      recipient = resolve_recipient(branch: branch, env: env)
      from_address = env["RESEND_FROM_EMAIL"].to_s.strip.presence || DEFAULT_FROM_EMAIL
      admin_base = env["ADMIN_APP_URL"].to_s.strip.presence || DEFAULT_ADMIN_BASE_URL
      admin_url = "#{admin_base.chomp('/')}/?section=careers&tab=applications&ref=#{CGI.escape(job_application.public_reference)}"
      preview_prefix = preview_routing?(env: env) ? "[PREVIEW] " : ""

      subject = "#{preview_prefix}[Ambros HR] New application #{job_application.public_reference} - #{posting.title} (#{branch.name})"

      text = <<~TEXT.strip
        #{preview_prefix}A new employment application has been submitted.

        Reference: #{job_application.public_reference}
        Position: #{posting.title}
        Branch: #{branch.name}
        Review in Ambros Staff Admin: #{admin_url}

        For applicant privacy, personal contact details and screening answers are encrypted and never included in email alerts. Sign in to Ambros Staff Admin with MFA to review this submission.
      TEXT

      {
        from: from_address,
        to: recipient,
        subject: subject,
        text: text
      }
    end

    def resolve_recipient(branch:, env: ENV)
      if preview_routing?(env: env)
        candidate = env["PREVIEW_SANDBOX_EMAIL"].to_s.strip.presence ||
                    env["EMAIL_SANDBOX_TO"].to_s.strip.presence ||
                    DEFAULT_SANDBOX_EMAIL
        return sanitize_preview_recipient(candidate)
      end

      candidate = env["CAREERS_HR_ALERT_EMAIL"].to_s.strip.presence ||
                  branch.contact_email.to_s.strip.presence
      sanitize_production_recipient(candidate)
    end

    def preview_routing?(env: ENV)
      PlatformMode.current(env: env) == "preview" || env["EMAIL_DELIVERY_MODE"].to_s.strip == "sandbox"
    end

    private

    def sanitize_preview_recipient(email)
      domain = email.to_s.split("@", 2).last.to_s.downcase
      return email if domain == ALLOWED_PREVIEW_SANDBOX_DOMAIN

      DEFAULT_SANDBOX_EMAIL
    end

    def sanitize_production_recipient(email)
      cleaned = email.to_s.strip
      return nil if cleaned.empty?

      domain = cleaned.split("@", 2).last.to_s.downcase
      return nil if domain.empty? || PlatformMode::PERSONAL_EMAIL_DOMAINS.include?(domain)

      cleaned
    end

    def send_via_resend!(api_key:, payload:)
      http = Net::HTTP.new(RESEND_URI.host, RESEND_URI.port)
      http.use_ssl = true
      http.open_timeout = 5
      http.read_timeout = 5

      request = Net::HTTP::Post.new(RESEND_URI)
      request["Authorization"] = "Bearer #{api_key}"
      request["Content-Type"] = "application/json"
      request.body = JSON.generate(payload)

      response = http.request(request)
      raise "Resend HTTP #{response.code}" unless response.is_a?(Net::HTTPSuccess)

      response
    end
  end
end
