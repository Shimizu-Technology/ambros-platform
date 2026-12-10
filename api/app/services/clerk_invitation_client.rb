require "json"
require "net/http"
require "uri"

class ClerkInvitationClient
  # `reason` is :invalid_email when Clerk rejected the address itself (a typo), so the admin can
  # say so in plain words; anything else is :upstream (Clerk down, misconfigured, rate limited).
  class DeliveryError < StandardError
    attr_reader :reason

    def initialize(message = nil, reason: :upstream)
      super(message)
      @reason = reason
    end

    def invalid_email?
      reason == :invalid_email
    end
  end

  # Clerk error codes that mean "this email address is malformed".
  INVALID_EMAIL_CODES = %w[form_param_format_invalid form_identifier_invalid form_email_address_invalid].freeze

  Result = Data.define(:dispatched, :invitation_id, :status)

  INVITATIONS_ENDPOINT = "https://api.clerk.com/v1/invitations".freeze
  DEFAULT_ADMIN_APP_URL = "https://admin-ambros.shimizu-technology.com".freeze

  class << self
    def deliver!(staff_user, secret_key: ENV["CLERK_SECRET_KEY"], redirect_url: default_redirect_url)
      if secret_key.blank?
        if PlatformMode.enforced?
          raise DeliveryError, "CLERK_SECRET_KEY must be configured to dispatch Clerk staff invitations."
        end

        Rails.logger.info(
          "[ClerkInvitationClient] Skipping Clerk invitation dispatch (CLERK_SECRET_KEY unset) " \
          "for staff_user_id=#{staff_user.id}"
        )
        return Result.new(dispatched: false, invitation_id: nil, status: "skipped_unconfigured")
      end

      uri = URI.parse(INVITATIONS_ENDPOINT)
      http = Net::HTTP.new(uri.host, uri.port)
      http.use_ssl = (uri.scheme == "https")
      http.open_timeout = 5
      http.read_timeout = 10

      request = Net::HTTP::Post.new(uri.request_uri)
      request["Authorization"] = "Bearer #{secret_key}"
      request["Content-Type"] = "application/json"
      request.body = JSON.generate(
        email_address: staff_user.email,
        redirect_url: redirect_url,
        ignore_existing: true
      )

      response = http.request(request)
      parsed = parse_json(response.body)

      unless response.is_a?(Net::HTTPSuccess)
        detail = extract_error_detail(parsed)
        raise DeliveryError.new(
          "Clerk invitation API rejected request (HTTP #{response.code}#{detail}).",
          reason: invalid_email_rejection?(response.code, parsed) ? :invalid_email : :upstream
        )
      end

      Result.new(
        dispatched: true,
        invitation_id: parsed["id"]&.to_s.presence,
        status: parsed["status"]&.to_s.presence || "pending"
      )
    rescue SocketError, Timeout::Error, Errno::ECONNREFUSED, Errno::ECONNRESET, EOFError, Net::HTTPBadResponse, OpenSSL::SSL::SSLError => e
      raise DeliveryError, "Unable to reach Clerk invitation API: #{e.class}"
    end

    private

    def default_redirect_url
      ENV["ADMIN_APP_URL"].presence || DEFAULT_ADMIN_APP_URL
    end

    def parse_json(body)
      return {} if body.blank?

      JSON.parse(body)
    rescue JSON::ParserError
      {}
    end

    # A 422 about the email_address param ("is invalid"), not about a duplicate or the request.
    def invalid_email_rejection?(status, parsed)
      return false unless status.to_s == "422"

      Array(parsed["errors"]).any? do |error|
        next false unless error.is_a?(Hash)

        param = error.dig("meta", "param_name").to_s
        about_email = param.empty? || param == "email_address"
        about_email && (INVALID_EMAIL_CODES.include?(error["code"].to_s) || error["message"].to_s.match?(/\bis invalid\b/i))
      end
    end

    def extract_error_detail(parsed)
      first_error = parsed["errors"]&.first
      message = first_error.is_a?(Hash) ? (first_error["message"] || first_error["code"]) : nil
      message.present? ? ": #{message}" : ""
    end
  end
end
