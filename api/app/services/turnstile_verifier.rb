require "json"
require "net/http"
require "uri"

class TurnstileVerifier
  Result = Data.define(:success, :code, :message)

  VERIFY_ENDPOINT = "https://challenges.cloudflare.com/turnstile/v0/siteverify".freeze

  class << self
    attr_accessor :custom_verifier

    def verify(token:, remote_ip: nil, env: ENV)
      if custom_verifier.respond_to?(:call)
        return custom_verifier.call(token: token, remote_ip: remote_ip)
      end

      secret_key = env["TURNSTILE_SECRET_KEY"].to_s.strip
      if secret_key.empty?
        if fail_closed_when_unconfigured?(env: env)
          return Result.new(
            success: false,
            code: "turnstile_unconfigured",
            message: "Human verification is temporarily unavailable. Please try again shortly."
          )
        end

        return Result.new(success: true, code: "turnstile_skipped_non_production", message: nil)
      end

      cleaned_token = token.to_s.strip
      if cleaned_token.empty?
        return Result.new(
          success: false,
          code: "turnstile_token_missing",
          message: "Please complete the verification check and try again."
        )
      end

      verify_remote(secret_key: secret_key, token: cleaned_token, remote_ip: remote_ip)
    end

    private

    def fail_closed_when_unconfigured?(env:)
      PlatformMode.current(env: env) == "production" ||
        Rails.env.production? ||
        env["TURNSTILE_ENFORCE"].to_s == "true"
    end

    def verify_remote(secret_key:, token:, remote_ip:)
      uri = URI.parse(VERIFY_ENDPOINT)
      http = Net::HTTP.new(uri.host, uri.port)
      http.use_ssl = (uri.scheme == "https")
      http.open_timeout = 3
      http.read_timeout = 5

      request = Net::HTTP::Post.new(uri.request_uri)
      form_params = {
        "secret" => secret_key,
        "response" => token
      }
      form_params["remoteip"] = remote_ip.to_s.strip if remote_ip.present?
      request.set_form_data(form_params)

      response = http.request(request)
      unless response.is_a?(Net::HTTPSuccess)
        return Result.new(
          success: false,
          code: "turnstile_verification_failed",
          message: "Verification check failed. Please retry."
        )
      end

      parsed = JSON.parse(response.body.to_s)
      if parsed["success"] == true
        Result.new(success: true, code: "verified", message: nil)
      else
        Result.new(
          success: false,
          code: "turnstile_verification_failed",
          message: "Verification check could not be confirmed. Please retry."
        )
      end
    rescue JSON::ParserError, SocketError, Timeout::Error, IOError,
           Errno::ECONNREFUSED, Errno::ECONNRESET, Errno::EHOSTUNREACH, Errno::ENETUNREACH,
           EOFError, Net::HTTPBadResponse, OpenSSL::SSL::SSLError
      Result.new(
        success: false,
        code: "turnstile_verification_failed",
        message: "Verification check could not be reached. Please retry."
      )
    end
  end
end
