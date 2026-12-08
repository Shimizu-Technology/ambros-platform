require "net/http"
require "json"
require "uri"
require "openssl"
require "socket"

class TurnstileVerifier
  VERIFY_URI = URI("https://challenges.cloudflare.com/turnstile/v0/siteverify").freeze
  NETWORK_ERRORS = [
    Net::OpenTimeout,
    Net::ReadTimeout,
    Errno::ECONNREFUSED,
    Errno::ECONNRESET,
    Errno::EHOSTUNREACH,
    Errno::ENETUNREACH,
    OpenSSL::SSL::SSLError,
    IOError,
    SocketError
  ].freeze

  Result = Data.define(:success?, :error_message)

  class << self
    attr_accessor :custom_verifier

    def verify(token:, remote_ip: nil, env: ENV)
      if custom_verifier
        return custom_verifier.call(token: token, remote_ip: remote_ip)
      end

      secret_key = env["TURNSTILE_SECRET_KEY"].to_s.strip
      if secret_key.empty?
        if PlatformMode.current(env: env) == "production" || Rails.env.production?
          return Result.new(
            success?: false,
            error_message: "Human verification is temporarily unavailable. Please try again later."
          )
        end

        return Result.new(success?: true, error_message: nil)
      end

      cleaned_token = token.to_s.strip
      if cleaned_token.empty?
        return Result.new(
          success?: false,
          error_message: "Please complete the human verification challenge before submitting."
        )
      end

      response_body = post_siteverify(secret_key: secret_key, token: cleaned_token, remote_ip: remote_ip)
      parsed = JSON.parse(response_body)

      if parsed["success"] == true
        Result.new(success?: true, error_message: nil)
      else
        Result.new(
          success?: false,
          error_message: "Human verification failed. Please refresh the challenge and try again."
        )
      end
    rescue *NETWORK_ERRORS, JSON::ParserError
      Result.new(
        success?: false,
        error_message: "Human verification could not be completed right now. Please try again."
      )
    rescue StandardError
      Result.new(
        success?: false,
        error_message: "Human verification could not be completed right now. Please try again."
      )
    end

    private

    def post_siteverify(secret_key:, token:, remote_ip:)
      http = Net::HTTP.new(VERIFY_URI.host, VERIFY_URI.port)
      http.use_ssl = true
      http.open_timeout = 5
      http.read_timeout = 5

      request = Net::HTTP::Post.new(VERIFY_URI)
      payload = { secret: secret_key, response: token }
      payload[:remoteip] = remote_ip if remote_ip.present?
      request.set_form_data(payload)

      response = http.request(request)
      raise "Turnstile HTTP #{response.code}" unless response.is_a?(Net::HTTPSuccess)

      response.body
    end
  end
end
