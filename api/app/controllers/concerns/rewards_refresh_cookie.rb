# Keeps a Rewards member signed in across closed tabs (prod-readiness B-10).
#
# The refresh token lives only in an httpOnly cookie on the API host, never in a response body or
# in the app's storage. The short-lived access token stays in the app's memory.
#
#   __Host-cgr_refresh=<token>; Path=/; Secure; HttpOnly; SameSite=Lax; Expires=<refresh expiry>
#
# - __Host- means Secure, no Domain (this host only) and Path=/, so a sibling subdomain can't set
#   or shadow it. Local development over plain http uses "cgr_refresh" without Secure.
# - SameSite=Lax: the app and the API are same-site (current.shimizu-technology.com and
#   ambros-api.shimizu-technology.com in preview), so the app's credentialed fetch sends it and a
#   cross-site POST does not.
# - The expiry follows the session's sliding 30-day refresh window (ConsumerTokens::REFRESH_TTL,
#   capped by the 90-day absolute lifetime): 30 days with no visit signs the member out.
#
# CSRF: every request the cookie authenticates (refresh, sign-out by cookie) must also carry the
# Current app's exact Origin (RewardsAppOrigin), on top of SameSite. A sign-in only sets the cookie
# when it comes from that origin.
module RewardsRefreshCookie
  extend ActiveSupport::Concern
  include ActionController::Cookies

  SECURE_NAME = "__Host-cgr_refresh".freeze
  PLAIN_NAME = "cgr_refresh".freeze

  private

  def refresh_cookie_secure?
    Rails.env.production? || request.ssl?
  end

  def refresh_cookie_name
    refresh_cookie_secure? ? SECURE_NAME : PLAIN_NAME
  end

  def refresh_cookie
    cookies[refresh_cookie_name].presence
  end

  def app_origin_request?
    RewardsAppOrigin.allowed?(request.headers["Origin"])
  end

  def require_app_origin!
    raise ConsumerAuthError.new(:origin_not_allowed) unless app_origin_request?
  end

  # pair: a ConsumerTokens::Pair.
  def write_refresh_cookie(pair)
    cookies[refresh_cookie_name] = {
      value: pair.refresh_token,
      expires: pair.refresh_token_expires_at,
      path: "/",
      httponly: true,
      secure: refresh_cookie_secure?,
      same_site: :lax
    }
  end

  def clear_refresh_cookie
    cookies.delete(refresh_cookie_name, path: "/", httponly: true, secure: refresh_cookie_secure?, same_site: :lax)
  end
end
