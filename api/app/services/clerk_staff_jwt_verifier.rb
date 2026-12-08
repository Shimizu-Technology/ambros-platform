require "json"
require "jwt"
require "net/http"
require "uri"

class ClerkStaffJwtVerifier
  class VerificationError < StandardError; end
  class InvalidLaneError < VerificationError; end
  class ConfigurationError < VerificationError; end

  VerifiedToken = Data.define(:subject, :email, :email_verified, :mfa_verified, :claims)

  MFA_AMR_VALUES = %w[mfa totp otp hwk webauthn passkey backup_code].freeze
  JWKS_CACHE_TTL = 300
  ALLOWED_ALGORITHMS = %w[RS256].freeze

  @mutex = Mutex.new
  @cached_jwks = nil
  @cached_at = nil
  @custom_jwks_loader = nil

  class << self
    attr_accessor :custom_jwks_loader

    def reset_cache!
      @mutex.synchronize do
        @cached_jwks = nil
        @cached_at = nil
      end
    end

    def verify(token, issuer: ENV["CLERK_ISSUER"], audience: ENV["CLERK_STAFF_AUDIENCE"], jwks_url: ENV["CLERK_JWKS_URL"])
      raise VerificationError, "Missing bearer token" if token.blank?

      jwks = fetch_jwks(jwks_url: jwks_url)
      options = {
        algorithms: ALLOWED_ALGORITHMS,
        jwks: jwks,
        verify_expiration: true,
        verify_not_before: true,
        leeway: 5
      }

      if issuer.present?
        options[:iss] = issuer
        options[:verify_iss] = true
      elsif PlatformMode.enforced?
        raise ConfigurationError, "CLERK_ISSUER must be configured"
      end

      if audience.present?
        options[:aud] = audience
        options[:verify_aud] = true
      end

      payload, _header = JWT.decode(token, nil, true, options)
      validate_lane!(payload)
      validate_subject!(payload)

      VerifiedToken.new(
        subject: payload["sub"].to_s,
        email: payload["email"]&.to_s&.strip&.downcase.presence,
        email_verified: payload.key?("email_verified") ? payload["email_verified"] == true : true,
        mfa_verified: extract_mfa_verified(payload),
        claims: payload
      )
    rescue JWT::ExpiredSignature
      raise VerificationError, "Staff session token has expired"
    rescue JWT::InvalidIssuerError
      raise VerificationError, "Staff session token issuer is invalid"
    rescue JWT::InvalidAudError
      raise VerificationError, "Staff session token audience is invalid"
    rescue JWT::DecodeError, JWT::VerificationError => e
      raise VerificationError, "Invalid staff session token: #{e.message}"
    end

    private

    def fetch_jwks(jwks_url:)
      return custom_jwks_loader.call if custom_jwks_loader

      raise ConfigurationError, "CLERK_JWKS_URL must be configured" if jwks_url.blank?

      lambda do |opts|
        force_refresh = opts[:kid_not_found] || opts[:invalidate]
        load_remote_jwks(jwks_url, force_refresh: force_refresh)
      end
    end

    def load_remote_jwks(jwks_url, force_refresh: false)
      @mutex.synchronize do
        cache_valid = !force_refresh && @cached_jwks && @cached_at && (Time.current - @cached_at) < JWKS_CACHE_TTL
        return @cached_jwks if cache_valid

        uri = URI.parse(jwks_url)
        http = Net::HTTP.new(uri.host, uri.port)
        http.use_ssl = (uri.scheme == "https")
        http.open_timeout = 3
        http.read_timeout = 5

        response = http.get(uri.request_uri)
        unless response.is_a?(Net::HTTPSuccess)
          raise VerificationError, "Unable to fetch Clerk JWKS (HTTP #{response.code})"
        end

        @cached_jwks = JWT::JWK::Set.new(JSON.parse(response.body))
        @cached_at = Time.current
        @cached_jwks
      end
    rescue JSON::ParserError, SocketError, Timeout::Error, Errno::ECONNREFUSED => e
      raise VerificationError, "Unable to verify Clerk JWKS: #{e.message}"
    end

    def validate_lane!(payload)
      %w[lane actor_lane token_type].each do |key|
        next unless payload.key?(key) && payload[key].present?

        lane = payload[key].to_s.downcase
        unless lane == "staff"
          raise InvalidLaneError, "Token lane '#{lane}' is not permitted on admin endpoints"
        end
      end
    end

    def validate_subject!(payload)
      raise VerificationError, "Token subject (sub) is missing" if payload["sub"].blank?
    end

    def extract_mfa_verified(payload)
      return true if payload["mfa_verified"] == true

      fva = payload["fva"]
      return true if fva.is_a?(Array) && fva.length >= 2 && fva[1].is_a?(Integer) && fva[1] >= 0

      amr = payload["amr"]
      return true if amr.is_a?(Array) && amr.any? { |method| MFA_AMR_VALUES.include?(method.to_s.downcase) }

      false
    end
  end
end
