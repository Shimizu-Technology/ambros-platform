require "erb"
require "json"
require "net/http"
require "uri"

class ClerkInvitationClient
  # `reason` is :invalid_email when Clerk rejected the address itself (a typo), so the admin can
  # say so in plain words; anything else is :upstream (Clerk down, misconfigured, rate limited).
  class DeliveryError < StandardError
    attr_reader :reason, :http_status, :error_code

    def initialize(message = nil, reason: :upstream, http_status: nil, error_code: nil)
      super(message)
      @reason = reason
      @http_status = http_status
      @error_code = error_code if error_code.is_a?(String) && error_code.match?(/\A[a-zA-Z0-9_-]{1,80}\z/)
    end

    def invalid_email?
      reason == :invalid_email
    end
  end

  # Clerk error codes that mean "this email address is malformed".
  INVALID_EMAIL_CODES = %w[form_param_format_invalid form_identifier_invalid form_email_address_invalid].freeze
  NETWORK_ERRORS = [
    SocketError, Timeout::Error, IOError, EOFError,
    Errno::ECONNREFUSED, Errno::ECONNRESET, Errno::EHOSTUNREACH, Errno::ENETUNREACH, Errno::EPIPE,
    Net::HTTPBadResponse, OpenSSL::SSL::SSLError
  ].freeze

  # url is the sign-up link Clerk returns because we create the invitation with notify: false
  # (Clerk sends no email; StaffInviteEmail does). expires_at is a Time, or nil if Clerk sent none.
  Result = Data.define(:dispatched, :invitation_id, :status, :url, :expires_at) do
    def initialize(dispatched:, invitation_id:, status:, url: nil, expires_at: nil)
      super
    end
  end

  INVITATIONS_ENDPOINT = "https://api.clerk.com/v1/invitations".freeze
  # How long the link works. Sent to Clerk so the email and Clerk agree; the email prefers the
  # expires_at Clerk returns and falls back to this.
  EXPIRES_IN_DAYS = 30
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

      # notify: false: Clerk creates the invitation but sends no email of its own; the app sends
      # the branded StaffInviteEmail with the url Clerk returns.
      response = post_json(
        INVITATIONS_ENDPOINT,
        secret_key,
        {
          email_address: staff_user.email,
          redirect_url: redirect_url,
          ignore_existing: true,
          notify: false,
          expires_in_days: EXPIRES_IN_DAYS
        }
      )
      parsed = parse_json(response.body)

      unless response.is_a?(Net::HTTPSuccess)
        first_error = Array(parsed["errors"]).first
        raise DeliveryError.new(
          "Clerk invitation API rejected request (HTTP #{response.code}).",
          http_status: response.code.to_i,
          error_code: first_error.is_a?(Hash) ? first_error["code"] : nil,
          reason: invalid_email_rejection?(response.code, parsed) ? :invalid_email : :upstream
        )
      end

      Result.new(
        dispatched: true,
        invitation_id: parsed["id"]&.to_s.presence,
        status: parsed["status"]&.to_s.presence || "pending",
        url: parsed["url"]&.to_s.presence,
        expires_at: parse_timestamp(parsed["expires_at"])
      )
    rescue *NETWORK_ERRORS => e
      raise DeliveryError, "Unable to reach Clerk invitation API: #{e.class}"
    end

    # Best effort: used when our own invite email could not be sent, so the unsent link stops
    # working. Never raises (it runs inside the invite-failed cleanup path, which must always
    # complete); returns true only when Clerk confirmed the revoke.
    def revoke!(invitation_id, secret_key: ENV["CLERK_SECRET_KEY"])
      return false if invitation_id.blank? || secret_key.blank?

      response = post_json("#{INVITATIONS_ENDPOINT}/#{ERB::Util.url_encode(invitation_id)}/revoke", secret_key)
      return true if response.is_a?(Net::HTTPSuccess)

      Rails.logger.warn("[ClerkInvitationClient] Revoke refused for #{invitation_id} (HTTP #{response.code})")
      false
    rescue StandardError => e
      Rails.logger.warn("[ClerkInvitationClient] Unable to revoke #{invitation_id}: #{e.class}")
      false
    end

    private

    # body nil sends an empty POST (revoke takes no body), so no JSON content type either.
    def post_json(url, secret_key, body = nil)
      uri = URI.parse(url)
      http = Net::HTTP.new(uri.host, uri.port)
      http.use_ssl = (uri.scheme == "https")
      http.open_timeout = 5
      http.read_timeout = 10

      request = Net::HTTP::Post.new(uri.request_uri)
      request["Authorization"] = "Bearer #{secret_key}"
      unless body.nil?
        request["Content-Type"] = "application/json"
        request.body = JSON.generate(body)
      end
      http.request(request)
    end

    # Clerk documents expires_at as a Unix timestamp; its Backend API sends milliseconds, so
    # anything that large is read as milliseconds and anything smaller as seconds.
    def parse_timestamp(value)
      return nil unless value.is_a?(Numeric) && value.positive?

      seconds = value > 100_000_000_000 ? value / 1000.0 : value
      Time.zone.at(seconds)
    end

    def default_redirect_url
      ENV["ADMIN_APP_URL"].presence || DEFAULT_ADMIN_APP_URL
    end

    # Always a Hash: an array, string or number from Clerk reads as "no fields".
    def parse_json(body)
      return {} if body.blank?

      parsed = JSON.parse(body)
      parsed.is_a?(Hash) ? parsed : {}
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
  end
end
