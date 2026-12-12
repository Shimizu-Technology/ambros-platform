require "uri"

# The one browser origin allowed to use the Rewards refresh cookie: the Current Guam app at
# CURRENT_GUAM_APP_URL (MemberEmail.app_url; apps/current's dev server, RewardShortLink::
# DEVELOPMENT_APP_URL, in local development). Exact scheme, host and port, no wildcards. Never the
# staff admin app's origin, even if CURRENT_GUAM_APP_URL were set to it (separate lanes, AGENTS.md
# §4). It is:
# - the only origin Rack::Cors answers with Access-Control-Allow-Credentials on /api/v1/rewards
#   (config/initializers/cors.rb), and
# - the Origin every cookie-authenticated request must carry (CSRF; RewardsRefreshCookie).
module RewardsAppOrigin
  # apps/admin's local dev server (apps/admin/vite.config.ts).
  ADMIN_DEV_ORIGIN = "http://localhost:5174".freeze

  module_function

  def origin(env: ENV)
    candidate = origin_of(MemberEmail.app_url(env: env))
    return nil if candidate.nil? || admin_origins(env: env).include?(candidate)

    candidate
  end

  def admin_origins(env: ENV)
    [ ADMIN_DEV_ORIGIN, origin_of(InquiryNotificationService.admin_url(env: env)) ].compact
  end

  # "scheme://host[:port]" with the default port left out, or nil.
  def origin_of(url)
    return nil if url.nil?

    uri = URI.parse(url)
    return nil unless uri.is_a?(URI::HTTP) && uri.host.present?

    default_port = uri.scheme == "https" ? 443 : 80
    "#{uri.scheme}://#{uri.host.downcase}#{":#{uri.port}" unless uri.port == default_port}"
  rescue URI::InvalidURIError
    nil
  end

  def allowed?(candidate, env: ENV)
    expected = origin(env: env)
    candidate.is_a?(String) && expected.present? && ActiveSupport::SecurityUtils.secure_compare(candidate, expected)
  end
end
