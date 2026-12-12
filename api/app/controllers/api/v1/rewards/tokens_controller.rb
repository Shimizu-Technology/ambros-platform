module Api
  module V1
    module Rewards
      # The refresh token is read from, and written to, the httpOnly cookie only (RewardsRefreshCookie).
      class TokensController < BaseController
        # POST /api/v1/rewards/token/refresh: rotates the refresh cookie and returns a new access
        # token. Needs the Current app's Origin. 401 (cookie cleared) when the session is over;
        # 409 refresh_in_progress when another tab just refreshed (cookie kept; retry).
        def refresh
          require_app_origin!
          pair = ConsumerTokens.refresh!(refresh_cookie)
          write_refresh_cookie(pair)
          render json: { session: pair.as_json }, status: :ok
        rescue ConsumerAuthError => e
          clear_refresh_cookie if e.code == "invalid_refresh_token"
          raise
        end

        # DELETE /api/v1/rewards/session: signs this device out. Both credentials are honoured, and
        # neither can shield the other's session:
        # - a valid Bearer access token's session is always revoked, whatever cookie came with it
        #   (a stale, unknown or other session's cookie changes nothing about that);
        # - the refresh cookie's session is revoked too, from the Current app's Origin only.
        # Neither present: 401. A cookie from another origin with no valid Bearer: 403. The cookie
        # is cleared whenever the request is the app's.
        def destroy
          bearer = bearer_session
          cookie = refresh_cookie
          raise ConsumerAuthError.new(:missing_consumer_token) if bearer.nil? && cookie.nil?
          raise ConsumerAuthError.new(:origin_not_allowed) if bearer.nil? && !app_origin_request?

          ConsumerTokens.revoke_session!(bearer, reason: "signed_out") if bearer
          if cookie && app_origin_request?
            ConsumerTokens.revoke_by_refresh_token!(cookie)
            clear_refresh_cookie
          end
          head :no_content
        end

        private

        # The session behind a valid Bearer token, or nil when none was sent. An invalid or expired
        # one is a 401 only when there is no cookie to sign out with instead (an access token
        # lasts 15 minutes, so signing out later is normally by cookie).
        def bearer_session
          return nil if extract_bearer_token.blank?

          authenticate_consumer!
          current_consumer_session
        rescue ConsumerAuthError
          raise if refresh_cookie.nil?

          nil
        end
      end
    end
  end
end
