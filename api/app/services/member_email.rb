# Slice N3: what every email to a Rewards member shares. The links point at the API
# (API_PUBLIC_URL, for the confirm and unsubscribe pages) and the Current Guam app
# (CURRENT_GUAM_APP_URL). A marketing email also carries the company's physical address (CAN-SPAM),
# read from the headquarters island page (Islands screen, guam-hq), and the 21+ line (§4.4).
module MemberEmail
  HQ_SLUG = "guam-hq".freeze
  DEV_API_URL = "http://localhost:3000".freeze
  # apps/current in local development (one source: RewardShortLink::DEVELOPMENT_APP_URL).
  DEV_APP_URL = RewardShortLink::DEVELOPMENT_APP_URL
  # Every email to a member (drawing win, confirm link, Notify me, pickup receipt) comes from Current
  # Guam, never "Ambros Staff Admin". MEMBER_EMAIL_FROM sets it; production gets the real Current
  # Guam address at switch-over.
  DEFAULT_FROM_EMAIL = "Current Guam <noreply@shimizu-technology.com>".freeze

  module_function

  def from_address(env: ENV)
    env["MEMBER_EMAIL_FROM"].to_s.strip.presence || DEFAULT_FROM_EMAIL
  end

  # nil in preview or production when unset: the email then isn't sent ("email_not_set_up").
  def api_url(env: ENV)
    configured_url(env["API_PUBLIC_URL"], env) || (PlatformMode.enforced?(env: env) ? nil : DEV_API_URL)
  end

  def app_url(env: ENV)
    configured_url(env["CURRENT_GUAM_APP_URL"], env) || (PlatformMode.enforced?(env: env) ? nil : DEV_APP_URL)
  end

  # The headquarters address, one line, or nil when the Islands screen has none.
  def company_address
    address = Branch.find_by(slug: HQ_SLUG)&.address.to_s
    lines = address.split(/\r?\n/).map(&:strip).reject(&:empty?)
    lines.empty? ? nil : "Ambros Inc. · #{lines.join(', ')}"
  end

  # The marketing footer: why they got it, how to stop, the address and the 21+ line. nil when the
  # address is missing, so the caller doesn't send.
  def marketing_footer(unsubscribe_url)
    address = company_address
    return nil if address.nil?

    [
      "",
      "--",
      "You get this because you asked Current Guam Rewards to tell you, and you said yes to emails.",
      "Stop these emails: #{unsubscribe_url}",
      address,
      RewardReceiptService::RESPONSIBILITY_LINE
    ]
  end

  def configured_url(raw, env)
    url = raw.to_s.strip.chomp("/")
    return nil if url.empty?
    return nil unless url.match?(%r{\Ahttps://[^/\s]+}) || (!PlatformMode.enforced?(env: env) && url.match?(%r{\Ahttp://[^/\s]+}))

    url
  end
end
