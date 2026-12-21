require "json"
require "net/http"
require "openssl"
require "socket"
require "uri"

class TurnstileVerifier
  # Render preview runs RAILS_ENV=production with PLATFORM_MODE=preview, so gate on the platform mode.
  ROLLOUT_WINDOW_MODES = %w[preview development test].freeze
  VERIFY_ENDPOINT = "https://challenges.cloudflare.com/turnstile/v0/siteverify".freeze
  VERIFY_URI = URI(VERIFY_ENDPOINT).freeze
  NETWORK_ERRORS = [
    Net::OpenTimeout,
    Net::ReadTimeout,
    Timeout::Error,
    Errno::ECONNREFUSED,
    Errno::ECONNRESET,
    Errno::EHOSTUNREACH,
    Errno::ENETUNREACH,
    EOFError,
    Net::HTTPBadResponse,
    OpenSSL::SSL::SSLError,
    IOError,
    SocketError
  ].freeze

  class Result
    attr_reader :success, :code, :message

    def initialize(success: nil, code: nil, message: nil, error_message: nil, **kwargs)
      raw_success = kwargs.key?(:success?) ? kwargs[:success?] : success
      @success = raw_success == true
      @code = code
      @message = message || error_message
    end

    def success?
      @success
    end

    def error_message
      @message
    end
  end

  class << self
    attr_accessor :custom_verifier

    def verify(token:, action:, remote_ip: nil, env: ENV)
      if custom_verifier.respond_to?(:call)
        args = { token: token, remote_ip: remote_ip }
        args[:action] = action if accepts_action?(custom_verifier)
        return custom_verifier.call(**args)
      end

      secret_key = env["TURNSTILE_SECRET_KEY"].to_s.strip
      if secret_key.empty?
        if fail_closed_when_unconfigured?(env: env)
          return Result.new(
            success: false,
            code: "turnstile_unconfigured",
            message: "Human verification is temporarily unavailable. Please try again later."
          )
        end

        return Result.new(success: true, code: "turnstile_skipped_non_production", message: nil)
      end

      cleaned_token = token.to_s.strip
      if cleaned_token.empty?
        return Result.new(
          success: false,
          code: "turnstile_token_missing",
          message: "Please complete the human verification challenge before submitting."
        )
      end

      response_body = post_siteverify(secret_key: secret_key, token: cleaned_token, remote_ip: remote_ip)
      parsed = JSON.parse(response_body.to_s)

      if parsed["success"] == true && action_matches?(parsed["action"], action, env) && expected_host?(parsed["hostname"], action, env)
        Result.new(success: true, code: "verified", message: nil)
      else
        Result.new(
          success: false,
          code: "turnstile_verification_failed",
          message: "Human verification failed. Please refresh the challenge and try again."
        )
      end
    rescue *NETWORK_ERRORS, JSON::ParserError
      Result.new(
        success: false,
        code: "turnstile_verification_failed",
        message: "Human verification could not be completed right now. Please try again."
      )
    rescue StandardError
      Result.new(
        success: false,
        code: "turnstile_verification_failed",
        message: "Human verification could not be completed right now. Please try again."
      )
    end

    private

    def accepts_action?(callable)
      params = callable.respond_to?(:parameters) ? callable.parameters : callable.method(:call).parameters
      params.any? { |type, name| type == :keyrest || (%i[key keyreq].include?(type) && name == :action) }
    end

    # Exact match, except during an explicit preview rollout window: until the time in
    # TURNSTILE_ALLOW_MISSING_ACTION_UNTIL (ISO 8601), a token with NO action is still accepted so
    # forms already published before the action names keep working until the sites are released.
    # A wrong, non-empty action is always refused, the hostname is always checked, and production
    # never honours the window (nor an unset PLATFORM_MODE under RAILS_ENV=production).
    def action_matches?(token_action, action, env)
      return true if token_action == action
      return false unless token_action.to_s.empty?
      return false unless ROLLOUT_WINDOW_MODES.include?(PlatformMode.current(env: env))

      until_at = Time.iso8601(env["TURNSTILE_ALLOW_MISSING_ACTION_UNTIL"].to_s.strip)
      Time.current < until_at
    rescue ArgumentError
      false
    end

    # Both sites use the same widget key. The endpoint selects the action, never the request body.
    def expected_host?(hostname, action, env)
      site = case action
      when "inquiry", "job_application" then env["AMBROS_SITE_URL"]
      when "signup", "signin" then env["CURRENT_GUAM_APP_URL"]
      end
      uri = URI.parse(site.to_s.strip)
      uri.is_a?(URI::HTTP) && uri.host.present? && hostname.is_a?(String) && uri.host.casecmp?(hostname)
    rescue URI::InvalidURIError
      false
    end

    def fail_closed_when_unconfigured?(env:)
      PlatformMode.current(env: env) == "production" ||
        Rails.env.production? ||
        env["TURNSTILE_ENFORCE"].to_s == "true"
    end

    def post_siteverify(secret_key:, token:, remote_ip:)
      http = Net::HTTP.new(VERIFY_URI.host, VERIFY_URI.port)
      http.use_ssl = (VERIFY_URI.scheme == "https")
      http.open_timeout = 3
      http.read_timeout = 5

      request = Net::HTTP::Post.new(VERIFY_URI.request_uri)
      form_params = {
        "secret" => secret_key,
        "response" => token
      }
      form_params["remoteip"] = remote_ip.to_s.strip if remote_ip.present?
      request.set_form_data(form_params)

      response = http.request(request)
      raise Net::HTTPBadResponse, "Turnstile HTTP #{response.code}" unless response.is_a?(Net::HTTPSuccess)

      response.body.to_s
    end
  end
end
