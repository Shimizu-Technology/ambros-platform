require "uri"

# Where the HåfaPass seam points (spec §5). Two hosts, both from the environment:
# - HAFAPASS_API_BASE_URL: the API the poller reads (`GET /api/v1/events`). No default anywhere:
#   unset means the poller does nothing.
# - HAFAPASS_WEB_BASE_URL: the public site that serves `/events/:slug` and `/go/:code`. Pasted
#   links must be on this host, and the UTM fallback points here. Outside production it defaults to
#   the HåfaPass site; production must set it.
module HafapassConfig
  PREVIEW_WEB_BASE_URL = "https://hafapass.shimizu-technology.com".freeze
  HAFAGOLF_URL = "https://golf.shimizu-technology.com".freeze
  HAFAGOLF_HOST = "golf.shimizu-technology.com".freeze
  UTM_PARAMS = { utm_source: "current-guam", utm_medium: "referral", utm_campaign: "this-week" }.freeze

  module_function

  def api_base_url(env: ENV)
    normalize(env["HAFAPASS_API_BASE_URL"], allow_http: !production?(env))
  end

  def web_base_url(env: ENV)
    configured = normalize(env["HAFAPASS_WEB_BASE_URL"], allow_http: false)
    return configured if configured
    return nil if production?(env)

    PREVIEW_WEB_BASE_URL
  end

  def web_host(env: ENV)
    base = web_base_url(env: env)
    base && URI.parse(base).host
  end

  # The public HåfaPass event page with Current Guam's UTM tags (used when no /go/:code exists).
  def event_url(slug, env: ENV)
    base = web_base_url(env: env)
    return nil if base.nil? || slug.blank?

    "#{base}/events/#{URI.encode_www_form_component(slug.to_s)}?#{URI.encode_www_form(UTM_PARAMS)}"
  end

  # A pasted distribution link: https, on the HåfaPass web host, path exactly /go/<code>.
  def distribution_link?(url, env: ENV)
    uri = URI.parse(url.to_s.strip)
    uri.is_a?(URI::HTTPS) && uri.host.present? && uri.host.casecmp?(web_host(env: env).to_s) &&
      uri.userinfo.nil? && uri.port == 443 && uri.path.match?(%r{\A/go/[A-Za-z0-9_-]{4,64}/?\z}) && uri.fragment.nil?
  rescue URI::InvalidURIError
    false
  end

  def production?(env)
    PlatformMode.current(env: env) == "production"
  end

  def normalize(value, allow_http:)
    raw = value.to_s.strip.delete_suffix("/")
    return nil if raw.empty?

    uri = URI.parse(raw)
    ok = uri.is_a?(URI::HTTPS) || (allow_http && uri.is_a?(URI::HTTP))
    # An origin (optionally with a path prefix) only: a query string or fragment would corrupt
    # every URL built from it, so such a setting counts as unset.
    ok && uri.host.present? && uri.userinfo.nil? && uri.query.nil? && uri.fragment.nil? && !raw.include?("?") && !raw.include?("#") ? raw : nil
  rescue URI::InvalidURIError
    nil
  end
end
