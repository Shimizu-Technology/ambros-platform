require "uri"

# GET /s/{code}: the URL printed in every Rewards QR card.
#
# It answers before Rails' request logger runs, so the token never reaches the application log
# (Rails logs the raw path on its "Started GET" line, which filter_parameters can't redact). It does
# no database lookup and says nothing about whether the code exists: every /s/{anything} gets the
# same 303 to the Current Guam Scan tab, with the token moved into the URL fragment
# ({CURRENT_GUAM_APP_URL}/scan#code={TOKEN}). Browsers never send a fragment to a server or in a
# Referer, so the app's host logs and analytics don't see it either; the app reads it, strips it
# with history.replaceState, and POSTs it to /api/v1/rewards/claims after sign-in.
#
# Headers: X-Robots-Tag noindex (never in search), Referrer-Policy no-referrer (the page the camera
# opens can't leak the URL onward), Cache-Control no-store, Permissions-Policy camera=().
#
# CURRENT_GUAM_APP_URL must be an absolute https URL in production (http only in development and
# test) with no userinfo, query or fragment; anything else answers 503 rather than redirecting.
class RewardShortLink
  PATH = %r{\A/s/([^/]*)/?\z}
  TOKEN_SHAPE = /\A[0-9A-Za-z-]{1,64}\z/
  APP_URL_ENV = "CURRENT_GUAM_APP_URL".freeze
  # apps/current's local dev server (apps/current/vite.config.ts, port 5175). The one source for
  # the Current app's dev address: MemberEmail and RewardsAppOrigin read it from here.
  DEVELOPMENT_APP_URL = "http://localhost:5175".freeze
  HEADERS = {
    "X-Robots-Tag" => "noindex, nofollow, noarchive",
    "Referrer-Policy" => "no-referrer",
    "Cache-Control" => "no-store",
    "X-Content-Type-Options" => "nosniff",
    "Permissions-Policy" => "camera=()"
  }.freeze

  def initialize(app, env: ENV, production: -> { Rails.env.production? })
    @app = app
    @env = env
    @production = production
  end

  def call(rack_env)
    match = PATH.match(rack_env["PATH_INFO"].to_s)
    return @app.call(rack_env) unless match && %w[GET HEAD].include?(rack_env["REQUEST_METHOD"])

    app_url = configured_app_url
    if app_url.nil?
      log(rack_env, 503)
      body = rack_env["REQUEST_METHOD"] == "HEAD" ? [] : [ "Rewards scanning is not configured." ]
      return [ 503, HEADERS.merge("Content-Type" => "text/plain; charset=utf-8"), body ]
    end

    log(rack_env, 303)
    [ 303, HEADERS.merge("Location" => location(app_url, match[1]), "Content-Type" => "text/plain; charset=utf-8"), [] ]
  end

  private

  def location(app_url, raw)
    token = decode(raw)
    target = "#{app_url}/scan"
    # Only the safe characters a printed or typed code can contain go into the fragment; anything
    # else lands on the Scan tab with no code, where the typed-code field is.
    cleaned = TOKEN_SHAPE.match?(token) ? token.upcase.delete("-") : ""
    cleaned.empty? ? target : "#{target}#code=#{cleaned}"
  end

  # Bad percent syntax or bytes that aren't valid UTF-8 (/s/%FF, /s/%C0%AF) take the no-code
  # fallback instead of raising in the shape check.
  def decode(raw)
    decoded = URI.decode_www_form_component(raw)
    decoded.valid_encoding? ? decoded : ""
  rescue ArgumentError
    ""
  end

  def configured_app_url
    value = @env[APP_URL_ENV].to_s.strip.chomp("/")
    return nil if value.empty? && @production.call
    return DEVELOPMENT_APP_URL if value.empty?

    uri = URI.parse(value)
    allowed_scheme = @production.call ? uri.is_a?(URI::HTTPS) : uri.is_a?(URI::HTTP)
    return nil unless allowed_scheme && uri.host.present?
    return nil if uri.userinfo || uri.query || uri.fragment

    value
  rescue URI::InvalidURIError
    nil
  end

  # One redacted line in place of Rails' "Started GET /s/..." line.
  def log(rack_env, status)
    Rails.logger&.info("#{rack_env['REQUEST_METHOD']} /s/[FILTERED] #{status} request_id=#{rack_env['action_dispatch.request_id']}")
  end
end
