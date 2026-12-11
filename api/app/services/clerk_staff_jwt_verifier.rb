require "json"
require "jwt"
require "net/http"
require "uri"

class ClerkStaffJwtVerifier
  class VerificationError < StandardError; end
  class InvalidLaneError < VerificationError; end
  class ConfigurationError < VerificationError; end
  # The token was real but has run out (Clerk re-issues one every minute): not a guess.
  class TokenExpiredError < VerificationError; end
  # Clerk's key set couldn't be fetched (an outage, a timeout): nobody's token can be checked.
  class JwksUnavailableError < VerificationError; end

  VerifiedToken = Data.define(:subject, :email, :email_verified, :mfa_verified, :claims) do
    def mfa_verified?
      mfa_verified == true
    end
  end

  MFA_AMR_VALUES = %w[mfa].freeze
  JWKS_CACHE_TTL = 300
  # A token naming a key we don't have asks for a fresh key set, but not more than once a
  # minute: otherwise anyone could make the API call Clerk on every request with a made-up `kid`.
  JWKS_MIN_REFRESH_INTERVAL = 60
  # During a Clerk outage the last good key set keeps working for up to 30 minutes (keys rotate
  # rarely), and after a failed fetch nobody tries again for 30 seconds: requests meanwhile
  # don't each wait on a blocking call to a service that's down.
  JWKS_STALE_MAX = 1800
  JWKS_FAILURE_COOLDOWN = 30
  FETCH_ERRORS = [ JSON::ParserError, SocketError, Timeout::Error, Errno::ECONNREFUSED, Errno::ECONNRESET,
                   Errno::EHOSTUNREACH, Errno::ENETUNREACH, OpenSSL::SSL::SSLError, EOFError,
                   Net::HTTPBadResponse, JwksUnavailableError ].freeze
  ALLOWED_ALGORITHMS = %w[RS256].freeze

  @mutex = Mutex.new
  @cached_jwks = nil
  @cached_at = nil
  @failed_at = nil
  @custom_jwks_loader = nil

  class << self
    attr_accessor :custom_jwks_loader

    def reset_cache!
      @mutex.synchronize do
        @cached_jwks = nil
        @cached_at = nil
        @failed_at = nil
      end
    end

    def verify(token, issuer: ENV["CLERK_ISSUER"], audience: ENV["CLERK_STAFF_AUDIENCE"],
               jwks_url: ENV["CLERK_JWKS_URL"], allowed_origins: ENV["ALLOWED_ORIGINS"])
      raise VerificationError, "Missing bearer token" if token.blank?

      jwks = fetch_jwks(jwks_url: jwks_url)
      options = {
        algorithms: ALLOWED_ALGORITHMS,
        jwks: jwks,
        verify_expiration: true,
        verify_not_before: true,
        required_claims: %w[exp iat sub],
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
      validate_azp!(payload, allowed_origins: allowed_origins)

      VerifiedToken.new(
        subject: payload["sub"].to_s,
        email: payload["email"]&.to_s&.strip&.downcase.presence,
        email_verified: payload["email_verified"] == true,
        mfa_verified: extract_mfa_verified(payload),
        claims: payload
      )
    rescue JWT::ExpiredSignature
      raise TokenExpiredError, "Staff session token has expired"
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
        age = @cached_jwks && @cached_at ? Time.current - @cached_at : nil
        cache_valid = age && age < JWKS_CACHE_TTL && (!force_refresh || age < JWKS_MIN_REFRESH_INTERVAL)
        return @cached_jwks if cache_valid

        # A fetch just failed: fail fast (or keep the last good keys) instead of calling again.
        # A refresh for a key we don't have can't be answered by the old keys: that token may be
        # a real one signed with a rotated key, so it's "can't check right now" (503), never a
        # failed sign-in.
        if @failed_at && Time.current - @failed_at < JWKS_FAILURE_COOLDOWN
          return @cached_jwks if stale_keys_usable? && !force_refresh

          raise JwksUnavailableError, "Clerk JWKS unavailable (cooling down after a failed fetch)"
        end

        begin
          fetched = fetch_remote_jwks(jwks_url)
        rescue *FETCH_ERRORS => e
          @failed_at = Time.current
          return @cached_jwks if stale_keys_usable? && !force_refresh

          raise e.is_a?(JwksUnavailableError) ? e : JwksUnavailableError.new("Unable to verify Clerk JWKS: #{e.message}")
        end
        @failed_at = nil
        @cached_jwks = fetched
        @cached_at = Time.current
        @cached_jwks
      end
    end

    def stale_keys_usable?
      @cached_jwks && @cached_at && (Time.current - @cached_at) < JWKS_STALE_MAX
    end

    def fetch_remote_jwks(jwks_url)
      uri = URI.parse(jwks_url)
      http = Net::HTTP.new(uri.host, uri.port)
      http.use_ssl = (uri.scheme == "https")
      http.open_timeout = 3
      http.read_timeout = 5

      response = http.get(uri.request_uri)
      raise JwksUnavailableError, "Unable to fetch Clerk JWKS (HTTP #{response.code})" unless response.is_a?(Net::HTTPSuccess)

      JWT::JWK::Set.new(JSON.parse(response.body))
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

    def validate_azp!(payload, allowed_origins:)
      azp = payload["azp"].to_s.strip
      return if azp.blank? || allowed_origins.blank?

      permitted = allowed_origins.split(",").map { |origin| origin.strip.chomp("/") }.reject(&:empty?)
      return if permitted.empty?
      return if permitted.include?(azp.chomp("/"))

      raise VerificationError, "Staff session token authorized party (azp) is not permitted"
    end

    def extract_mfa_verified(payload)
      if payload.key?("fva") && payload["fva"].is_a?(Array)
        fva = payload["fva"]
        return fva.length >= 2 && fva[1].is_a?(Integer) && fva[1] >= 0
      end

      return true if payload["mfa_verified"] == true

      amr = payload["amr"]
      return true if amr.is_a?(Array) && amr.any? { |method| MFA_AMR_VALUES.include?(method.to_s.downcase) }

      false
    end
  end
end
