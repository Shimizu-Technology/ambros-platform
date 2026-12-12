require "digest"
require "jwt"
require "securerandom"

# Lane 2 session tokens for Current Guam Rewards.
#
# Access tokens are short-lived HS256 JWTs signed with a key derived from this environment's
# secret_key_base, with their own issuer, audience and lane claim. Staff Clerk tokens are RS256 from a
# different issuer, so neither verifier can accept the other lane's tokens.
#
# Refresh tokens are opaque random strings stored only as SHA-256 digests in consumer_refresh_tokens,
# one row per generation. They reach the member's browser only in the httpOnly refresh cookie
# (RewardsRefreshCookie), never in a response body. Each refresh supersedes the current generation
# and issues the next; presenting ANY superseded generation revokes the whole session (so
# T0 -> T1 -> T2, then T0 again, ends the session and T2 stops working). The one exception is
# REUSE_GRACE: the generation just before the current one, superseded only seconds ago on a live
# session, is what a second tab of the same browser sends when two tabs refresh at once, so it gets
# a retryable 409 (no tokens, no revoke) instead (second_tab?).
#
# Every write here (issue, refresh, revoke) runs inside ConsumerAuthLock for the session's account,
# then locks the session row, then its refresh-token rows.
class ConsumerTokens
  ISSUER = "ambros-platform/consumer-rewards".freeze
  AUDIENCE = "current-guam-rewards".freeze
  LANE = "consumer".freeze
  ALGORITHM = "HS256".freeze
  ACCESS_TTL = 15.minutes
  REFRESH_TTL = 30.days
  REFRESH_PREFIX = "cgr_".freeze
  REUSE_GRACE = 10.seconds

  # as_json leaves the refresh token out: it only ever travels in the cookie.
  Pair = Data.define(:access_token, :access_token_expires_at, :expires_in, :refresh_token, :refresh_token_expires_at) do
    def as_json(*)
      {
        token_type: "Bearer",
        access_token: access_token,
        access_token_expires_at: access_token_expires_at.utc.iso8601,
        expires_in: expires_in,
        refresh_token_expires_at: refresh_token_expires_at.utc.iso8601
      }
    end
  end

  Authenticated = Data.define(:consumer_account, :consumer_session)

  class << self
    # Caller must hold ConsumerAuthLock for this account.
    def issue!(account, now: Time.current)
      raw_refresh = generate_refresh_token
      session = account.consumer_sessions.create!(
        public_id: SecureRandom.uuid,
        refresh_expires_at: now + REFRESH_TTL,
        absolute_expires_at: now + ConsumerSession::MAX_LIFETIME
      )
      session.consumer_refresh_tokens.create!(token_digest: digest(raw_refresh), generation: 1)
      build_pair(account: account, session: session, raw_refresh: raw_refresh, now: now)
    end

    # Expiry is checked against the time read after the locks are held, so a refresh that waited
    # past refresh_expires_at is refused rather than extended.
    def refresh!(raw_refresh, now: nil)
      token = find_refresh_token(raw_refresh)
      raise ConsumerAuthError.new(:invalid_refresh_token) if token.nil?

      pair = ConsumerAuthLock.for_account(token.consumer_session.consumer_account, now: now) do |account, at|
        session = ConsumerSession.lock.find_by(id: token.consumer_session_id)
        presented = session && session.consumer_refresh_tokens.lock.find_by(id: token.id)
        next nil if presented.nil?

        unless presented.current?
          # Another tab of the same browser refreshed a moment ago: retry with the new cookie.
          next :refresh_in_progress if second_tab?(session, presented, account, at)

          # A superseded generation came back: the token chain leaked. End the session (committed
          # before the refusal is raised).
          session.revoke!(reason: "refresh_token_reuse", at: at)
          next nil
        end
        next nil if session.revoked? || session.refresh_expired?(now: at) || account.nil? || !account.active?

        new_raw = generate_refresh_token
        presented.update!(superseded_at: at)
        session.consumer_refresh_tokens.create!(token_digest: digest(new_raw), generation: presented.generation + 1)
        # Sliding expiry, capped at the session's absolute lifetime.
        session.update!(refresh_expires_at: [ at + REFRESH_TTL, session.absolute_expires_at ].min, last_refreshed_at: at)
        build_pair(account: account, session: session, raw_refresh: new_raw, now: at)
      end

      raise ConsumerAuthError.new(:refresh_in_progress) if pair == :refresh_in_progress

      pair || raise(ConsumerAuthError.new(:invalid_refresh_token))
    end

    # Sign-out by refresh token (any generation). Unknown tokens are a no-op.
    def revoke_by_refresh_token!(raw_refresh, now: nil)
      token = find_refresh_token(raw_refresh)
      revoke_session!(token.consumer_session, reason: "signed_out", now: now) if token
    end

    def revoke_session!(session, reason:, now: nil)
      ConsumerAuthLock.for_account(session.consumer_account, now: now) do |_account, at|
        ConsumerSession.lock.find_by(id: session.id)&.revoke!(reason: reason, at: at)
      end
    end

    # Returns Authenticated or raises ConsumerAuthError(:invalid_consumer_token).
    def authenticate!(access_token)
      raise ConsumerAuthError.new(:invalid_consumer_token) unless access_token.is_a?(String) && access_token.present?

      payload, = JWT.decode(
        access_token, signing_key, true,
        algorithms: [ ALGORITHM ],
        iss: ISSUER, verify_iss: true,
        aud: AUDIENCE, verify_aud: true,
        required_claims: %w[sub sid exp iat lane typ],
        verify_expiration: true,
        verify_iat: true,
        leeway: 5
      )
      raise ConsumerAuthError.new(:invalid_consumer_token) unless payload["lane"] == LANE && payload["typ"] == "access"

      session = ConsumerSession.includes(:consumer_account).find_by(public_id: payload["sid"].to_s)
      account = session&.consumer_account
      # The JWT leeway covers clock skew on ordinary expiry, but never stretches the session's
      # absolute 90-day deadline: that is checked here with no leeway.
      if session.nil? || session.revoked? || session.absolute_expires_at <= Time.current ||
         account.nil? || !account.active? || account.public_reference != payload["sub"].to_s
        raise ConsumerAuthError.new(:invalid_consumer_token)
      end

      Authenticated.new(consumer_account: account, consumer_session: session)
    rescue JWT::DecodeError
      raise ConsumerAuthError.new(:invalid_consumer_token)
    end

    private

    # The only replay that isn't a leak: the generation just before the current one, superseded
    # within REUSE_GRACE, on a live, unexpired session of an active account (two tabs refreshing
    # at once). Anything older or later, or on an ended session, revokes the family.
    def second_tab?(session, presented, account, at)
      current = session.consumer_refresh_tokens.current.first
      !session.revoked? && !session.refresh_expired?(now: at) && account&.active? &&
        current.present? && presented.generation == current.generation - 1 &&
        presented.superseded_at > at - REUSE_GRACE
    end

    def find_refresh_token(raw_refresh)
      return nil unless raw_refresh.is_a?(String) && raw_refresh.start_with?(REFRESH_PREFIX)

      # One joined query, so a session or account removed concurrently (retention, purge) makes the
      # token unknown instead of leaving a dangling association. Writes still re-read under the lock.
      ConsumerRefreshToken.joins(consumer_session: :consumer_account)
                          .includes(consumer_session: :consumer_account)
                          .find_by(token_digest: digest(raw_refresh))
    end

    def build_pair(account:, session:, raw_refresh:, now:)
      # Never outlives the session's absolute lifetime.
      access_expires_at = [ now + ACCESS_TTL, session.absolute_expires_at ].min
      payload = {
        iss: ISSUER,
        aud: AUDIENCE,
        sub: account.public_reference,
        sid: session.public_id,
        lane: LANE,
        typ: "access",
        iat: now.to_i,
        exp: access_expires_at.to_i,
        jti: SecureRandom.uuid
      }
      Pair.new(
        access_token: JWT.encode(payload, signing_key, ALGORITHM),
        access_token_expires_at: access_expires_at,
        expires_in: (access_expires_at - now).to_i,
        refresh_token: raw_refresh,
        refresh_token_expires_at: session.refresh_expires_at
      )
    end

    def signing_key
      Rails.application.key_generator.generate_key("ambros-platform/consumer-access-token/v1", 32)
    end

    def generate_refresh_token
      "#{REFRESH_PREFIX}#{SecureRandom.urlsafe_base64(32)}"
    end

    def digest(raw)
      Digest::SHA256.hexdigest(raw)
    end
  end
end
