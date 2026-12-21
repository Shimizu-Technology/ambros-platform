class Rack::Attack
  # ActionDispatch::RemoteIp runs before Rack::Attack. Reuse its decision for every rule.
  class Request
    def ip
      @client_ip ||= ActionDispatch::Request.new(env).remote_ip
    end
  end

  def self.configure_cache!(environment: Rails.env)
    cache.store = ThrottleCounter if environment.production?
  end

  Rails.application.config.after_initialize { Rack::Attack.configure_cache! }

  # A throttle setting from the environment: blank means the default; anything else must be a
  # positive base-10 integer ("0300" is 300, not octal), or boot fails instead of silently
  # throttling every request (0) or none.
  def self.positive_int_env(name, default)
    raw = ENV.fetch(name, "").to_s.strip
    return default if raw.empty?

    value = Integer(raw, 10, exception: false)
    return value if value&.positive?

    raise ArgumentError, "#{name} must be a positive integer, got #{raw.inspect}"
  end

  # The path every throttle matches on. Rails' router treats "//" as "/", so
  # POST /api/v1/rewards//claims or //api/v1/rewards/claims reaches the controller; squeezing
  # repeated slashes here makes those count against the same limits as the plain path.
  def self.path_of(req)
    req.path.squeeze("/")
  end

  INQUIRY_THROTTLE_LIMIT = positive_int_env("INQUIRY_RATE_LIMIT_MAX", 10)
  INQUIRY_THROTTLE_PERIOD = positive_int_env("INQUIRY_RATE_LIMIT_PERIOD_SECONDS", 600).seconds

  BASELINE_THROTTLE_LIMIT = positive_int_env("BASELINE_RATE_LIMIT_MAX", 300)
  # One visitor's 5-minute session (home, brands with a typed search, a brand, Back, contact)
  # makes about 40 public GETs. Several visitors behind one office IP (a pitch room, Ambros
  # HQ) would hit the 300 baseline, so public reads get their own, wider per-IP budget
  # (about 35 concurrent heavy sessions). Writes and every non-public path stay on the
  # baseline, with the tight per-endpoint form throttles below on top.
  PUBLIC_READ_THROTTLE_LIMIT = positive_int_env("PUBLIC_READ_RATE_LIMIT_MAX", 1500)
  PUBLIC_READ_PATH = %r{\A/api/v1/public/}
  UNTHROTTLED_PATHS = [ "/api/v1/health", "/up" ].freeze

  def self.public_read?(req)
    (req.get? || req.head?) && path_of(req).match?(PUBLIC_READ_PATH)
  end

  # Staff admin calls (slice M-Q1). One staff member adding 20 photos makes about 60-100 calls
  # (start, finalize and a check per photo, plus one batch status poll a tick for all of them),
  # and several staff share one office IP, so the admin API has its own, wider per-IP budget
  # instead of the 300 baseline. It's keyed by IP only: nothing in an unverified token can be
  # trusted to pick a bucket.
  #
  # Tokens that don't verify are counted per IP too (admin_auth_failure!, called by
  # Api::V1::Admin::BaseController). Past ADMIN_AUTH_FAILURE_LIMIT in the period, only requests
  # that also fail are answered 429; a valid token is never refused, so one person's bad token
  # can't lock the rest of the office out. Expired tokens and Clerk outages aren't counted.
  ADMIN_PATH = %r{\A/api/v1/admin(?:[/.]|\z)}
  ADMIN_THROTTLE_LIMIT = positive_int_env("ADMIN_RATE_LIMIT_MAX", 1500)
  ADMIN_AUTH_FAILURE_LIMIT = positive_int_env("ADMIN_AUTH_FAILURE_LIMIT", 30)
  ADMIN_AUTH_FAILURE_PERIOD = positive_int_env("ADMIN_AUTH_FAILURE_PERIOD_SECONDS", 300).seconds

  def self.admin_path?(req)
    path_of(req).match?(ADMIN_PATH)
  end

  # Slice N4: Resend's delivery webhook. A campaign brings several events per member (delivered,
  # opened, clicked) from Resend's shared senders, so signed messages get their own budget instead
  # of the 300 baseline. Messages that fail the signature check are counted per IP
  # (resend_webhook_failure!, called by the controller); past RESEND_WEBHOOK_FAILURE_LIMIT in the
  # period only failing messages are answered 429, so a forger is cut off quickly and Resend's own
  # signed messages never are.
  RESEND_WEBHOOK_PATH = %r{\A/api/v1/webhooks/resend(?:\.[^/]+)?/?\z}
  RESEND_WEBHOOK_THROTTLE_LIMIT = positive_int_env("RESEND_WEBHOOK_RATE_LIMIT_MAX", 3000)
  RESEND_WEBHOOK_FAILURE_LIMIT = positive_int_env("RESEND_WEBHOOK_FAILURE_LIMIT", 20)
  RESEND_WEBHOOK_FAILURE_PERIOD = 10.minutes

  # Counts one unsigned or forged webhook message from this IP and returns the count.
  def self.resend_webhook_failure!(ip)
    return 0 if ip.blank?

    cache.count("resend_webhook_failures:#{ip}", RESEND_WEBHOOK_FAILURE_PERIOD.to_i).to_i
  end

  def self.resend_webhook?(req)
    req.post? && path_of(req).match?(RESEND_WEBHOOK_PATH)
  end

  # Counts one failed admin sign-in from this IP in the current period and returns the count.
  def self.admin_auth_failure!(ip)
    return 0 if ip.blank?

    cache.count("admin_auth_failures:#{ip}", ADMIN_AUTH_FAILURE_PERIOD.to_i).to_i
  end

  # D-25: the deep check queries the database, and anything that polls the database often keeps Neon
  # awake (PRODUCTION_RUNTIME_AND_COST_GUIDE §3). It's meant for an hourly monitor or a check by hand,
  # so one IP gets a few an hour; the frequent uptime monitor polls the database-free /up instead.
  # A format suffix or trailing slash counts too, so it can't step around the limit.
  DEEP_HEALTH_PATH = %r{\A/up/deep(?:\.[^/]+)?/?\z}
  DEEP_HEALTH_THROTTLE_LIMIT = positive_int_env("DEEP_HEALTH_RATE_LIMIT_MAX", 10)
  throttle("health/deep/ip", limit: proc { DEEP_HEALTH_THROTTLE_LIMIT }, period: 1.hour) do |req|
    req.ip if path_of(req).match?(DEEP_HEALTH_PATH)
  end

  # Baseline IP throttle for writes and non-public reads; endpoint-specific OTP and form
  # throttles are layered below. The admin API has its own budget (above).
  throttle("req/ip", limit: proc { BASELINE_THROTTLE_LIMIT }, period: 5.minutes) do |req|
    req.ip unless UNTHROTTLED_PATHS.include?(path_of(req)) || public_read?(req) || admin_path?(req) ||
                  unsubscribe_genuine?(req) || resend_webhook?(req)
  end

  throttle("webhooks/resend/ip", limit: proc { RESEND_WEBHOOK_THROTTLE_LIMIT }, period: 5.minutes) do |req|
    req.ip if resend_webhook?(req)
  end

  # Members' replies to our SMS number (ClickSend's inbound webhook). Each one is a text a person
  # typed, so a modest per-IP budget is plenty; a wrong token is refused before anything is written,
  # and counted (clicksend_webhook_failure!, called by the controller): past
  # CLICKSEND_WEBHOOK_FAILURE_LIMIT in the period, wrong-token calls are answered 429.
  CLICKSEND_WEBHOOK_PATH = %r{\A/api/v1/webhooks/clicksend/inbound(?:\.[^/]+)?/?\z}
  CLICKSEND_WEBHOOK_THROTTLE_LIMIT = positive_int_env("CLICKSEND_WEBHOOK_RATE_LIMIT", 120)
  CLICKSEND_WEBHOOK_FAILURE_LIMIT = positive_int_env("CLICKSEND_WEBHOOK_FAILURE_LIMIT", 20)
  CLICKSEND_WEBHOOK_FAILURE_PERIOD = 10.minutes

  # Counts one wrong-token ClickSend webhook call from this IP and returns the count.
  def self.clicksend_webhook_failure!(ip)
    return 0 if ip.blank?

    cache.count("clicksend_webhook_failures:#{ip}", CLICKSEND_WEBHOOK_FAILURE_PERIOD.to_i).to_i
  end

  throttle("webhooks/clicksend/ip", limit: proc { CLICKSEND_WEBHOOK_THROTTLE_LIMIT }, period: 5.minutes) do |req|
    req.ip if req.post? && path_of(req).match?(CLICKSEND_WEBHOOK_PATH)
  end

  throttle("admin/ip", limit: proc { ADMIN_THROTTLE_LIMIT }, period: 5.minutes) do |req|
    req.ip if admin_path?(req)
  end

  # Public read-only content (brands, branches, events, settings): a wider per-IP budget.
  throttle("public_reads/ip", limit: proc { PUBLIC_READ_THROTTLE_LIMIT }, period: 5.minutes) do |req|
    req.ip if public_read?(req) && !unsubscribe_genuine?(req)
  end

  # Counted partner event links (Current Guam This Week). They are public GETs, so they also count
  # against the public-read budget; this tighter limit keeps one connection from inflating the
  # click counts.
  OUTBOUND_CLICK_THROTTLE_LIMIT = positive_int_env("OUTBOUND_CLICK_RATE_LIMIT_MAX", 60)
  throttle("public_outbound/ip", limit: proc { OUTBOUND_CLICK_THROTTLE_LIMIT }, period: 5.minutes) do |req|
    req.ip if path_of(req).match?(%r{\A/api/v1/public/outbound/})
  end

  # Unsubscribe links (slice N2). A genuine token (MarketingUnsubscribe.genuine?, a decrypt with no
  # database read) skips the baseline and public-read budgets and has only a very high ceiling, so
  # Gmail's or Yahoo's shared egress IPs posting one-click unsubscribes never get a 429. A bad token
  # is counted tightly per connection, so guessing tokens is slow.
  # A trailing slash is matched too, so "/unsubscribe/<token>/" can't dodge the bad-token count.
  UNSUBSCRIBE_PATH = %r{\A/api/v1/public/unsubscribe/([^/]+)/?\z}
  UNSUBSCRIBE_INVALID_LIMIT = positive_int_env("UNSUBSCRIBE_INVALID_RATE_LIMIT_MAX", 20)
  UNSUBSCRIBE_GENUINE_LIMIT = positive_int_env("UNSUBSCRIBE_GENUINE_RATE_LIMIT_MAX", 5000)

  # nil off the unsubscribe path; otherwise true or false, worked out once per request.
  def self.unsubscribe_genuine?(req)
    match = UNSUBSCRIBE_PATH.match(path_of(req))
    return nil unless match

    req.env.fetch("ambros.unsubscribe_genuine") do
      req.env["ambros.unsubscribe_genuine"] = MarketingUnsubscribe.genuine?(Rack::Utils.unescape_path(match[1]))
    end
  end

  throttle("public_unsubscribe/invalid/ip", limit: proc { UNSUBSCRIBE_INVALID_LIMIT }, period: 10.minutes) do |req|
    req.ip if unsubscribe_genuine?(req) == false
  end

  throttle("public_unsubscribe/genuine/ip", limit: proc { UNSUBSCRIBE_GENUINE_LIMIT }, period: 5.minutes) do |req|
    req.ip if unsubscribe_genuine?(req) == true
  end

  # Slice N3: the "Confirm your email" link. Bad tokens (forged, edited, guessed) are throttled
  # tightly per connection; genuine ones stay on the baseline.
  EMAIL_CONFIRMATION_INVALID_LIMIT = positive_int_env("EMAIL_CONFIRMATION_INVALID_RATE_LIMIT_MAX", 20)

  def self.email_confirmation_genuine?(req)
    match = EmailConfirmation::PATH.match(path_of(req))
    return nil unless match

    req.env.fetch("ambros.email_confirmation_genuine") do
      req.env["ambros.email_confirmation_genuine"] = EmailConfirmation.genuine?(Rack::Utils.unescape_path(match[1]))
    end
  end

  throttle("public_email_confirmation/invalid/ip", limit: proc { EMAIL_CONFIRMATION_INVALID_LIMIT },
                                                   period: 10.minutes) do |req|
    req.ip if email_confirmation_genuine?(req) == false
  end

  # Public 5-door inquiry submission throttle
  throttle("public_inquiries/ip", limit: INQUIRY_THROTTLE_LIMIT, period: INQUIRY_THROTTLE_PERIOD) do |req|
    req.ip if req.post? && path_of(req).match?(%r{\A/api/v1/public/inquiries(?:\.[^/]+)?/?\z})
  end

  # Keep the existing per-request careers limits configurable while validating
  # them at boot, before any submissions arrive.
  def self.careers_limit(&limit)
    limit.call
    limit
  end

  # Careers online application submission throttle
  APPLY_LIMIT = careers_limit { positive_int_env("CAREERS_APPLY_RATE_LIMIT", 5) }
  APPLY_PERIOD = positive_int_env("CAREERS_APPLY_RATE_PERIOD_SECONDS", 600).seconds
  throttle("careers/apply/ip", limit: APPLY_LIMIT, period: APPLY_PERIOD) do |req|
    req.ip if req.post? && path_of(req).match?(%r{\A/api/v1/public/jobs/[^/]+/applications(?:\.[^/]+)?/?\z})
  end

  # "Send a test" on the Owner's "Who gets emails" screen (slice N1a): each press is a real email,
  # so 5 per 10 minutes per connection is plenty and keeps the button from becoming a mail cannon.
  NOTIFICATION_TEST_THROTTLE_LIMIT = positive_int_env("NOTIFICATION_TEST_RATE_LIMIT", 5)
  throttle("admin/notification_test/ip", limit: proc { NOTIFICATION_TEST_THROTTLE_LIMIT }, period: 10.minutes) do |req|
    req.ip if req.post? && path_of(req).match?(%r{\A/api/v1/admin/notification_recipients/[^/]+/send_test(?:\.[^/]+)?/?\z})
  end

  # Inquiry search (slice I1): each search decrypts up to 2,000 inquiries, so a connection gets 30
  # searches a minute. Plain list loads (no q) aren't counted here.
  INQUIRY_SEARCH_THROTTLE_LIMIT = positive_int_env("INQUIRY_SEARCH_RATE_LIMIT", 30)
  throttle("admin/inquiry_search/ip", limit: proc { INQUIRY_SEARCH_THROTTLE_LIMIT }, period: 1.minute) do |req|
    req.ip if (req.get? || req.head?) && path_of(req).match?(%r{\A/api/v1/admin/inquiries(?:\.[^/]+)?/?\z}) &&
              req.params["q"].to_s.strip.present?
  end

  # Applicant name search (slice C1-HR): the same budget and rule as inquiry search, since each
  # search decrypts up to 2,000 applications. A whole reference (APP-20261209-AB12CD, opened from
  # an alert email) is matched in SQL only, so it isn't counted.
  APPLICATION_SEARCH_THROTTLE_LIMIT = positive_int_env("APPLICATION_SEARCH_RATE_LIMIT", 30)
  throttle("admin/application_search/ip", limit: proc { APPLICATION_SEARCH_THROTTLE_LIMIT }, period: 1.minute) do |req|
    query = req.params["q"].to_s.strip
    req.ip if (req.get? || req.head?) && path_of(req).match?(%r{\A/api/v1/admin/job_applications(?:\.[^/]+)?/?\z}) &&
              query.present? && !JobApplication::REFERENCE_FORMAT.match?(query)
  end

  # Members lookup (slice M1): each staff member also has their own budget, counted in the
  # controller; this one stops a shared connection from trying numbers faster than staff could type.
  MEMBER_LOOKUP_THROTTLE_LIMIT = positive_int_env("MEMBER_LOOKUP_RATE_LIMIT", 60)
  throttle("admin/member_lookup/ip", limit: proc { MEMBER_LOOKUP_THROTTLE_LIMIT }, period: 10.minutes) do |req|
    req.ip if req.post? && path_of(req).match?(%r{\A/api/v1/admin/members/lookup(?:\.[^/]+)?/?\z})
  end

  # Careers private applicant document upload-token throttle
  UPLOAD_TOKEN_LIMIT = careers_limit { positive_int_env("CAREERS_UPLOAD_TOKEN_RATE_LIMIT", 15) }
  UPLOAD_TOKEN_PERIOD = positive_int_env("CAREERS_UPLOAD_TOKEN_RATE_PERIOD_SECONDS", 600).seconds
  UPLOAD_TOKEN_DAILY_LIMIT = positive_int_env("CAREERS_UPLOAD_TOKENS_PER_IP_PER_DAY", 60)
  UPLOAD_TOKEN_PATH = %r{\A/api/v1/public/jobs/[^/]+/upload_tokens(?:\.[^/]+)?/?\z}
  throttle("careers/upload_tokens/ip", limit: UPLOAD_TOKEN_LIMIT, period: UPLOAD_TOKEN_PERIOD) do |req|
    req.ip if req.post? && path_of(req).match?(UPLOAD_TOKEN_PATH)
  end

  throttle("careers/upload_tokens/ip/day", limit: proc { UPLOAD_TOKEN_DAILY_LIMIT }, period: 1.day) do |req|
    req.ip if req.post? && path_of(req).match?(UPLOAD_TOKEN_PATH)
  end

  # Current Guam Rewards (Lane 2). Per-number and per-address send and lockout limits live in
  # ConsumerPhoneGuard and ConsumerEmailGuard
  # (counted under ConsumerAuthLock); these per-IP limits sit in front of them. Settings are parsed
  # once at boot with positive_int_env (blank = default, zero/garbage = boot failure).
  #
  # Paths match ANY format suffix the router accepts (".json", ".xml", ...) and a trailing slash,
  # so a suffix can't step around a limit. Rewards paths are never public reads, so they also
  # always count against the baseline above, never the wider public-read budget.
  REWARDS_PATH_END = '(?:\.[^/]+)?/?\z'.freeze
  REWARDS_RATE_PERIOD = positive_int_env("REWARDS_RATE_PERIOD_SECONDS", 600).seconds
  REWARDS_THROTTLES = {
    "rewards/signup/ip" => [ %r{\A/api/v1/rewards/signup#{REWARDS_PATH_END}}, positive_int_env("REWARDS_SIGNUP_RATE_LIMIT", 5) ],
    "rewards/otp/ip" => [ %r{\A/api/v1/rewards/otp#{REWARDS_PATH_END}}, positive_int_env("REWARDS_OTP_RATE_LIMIT", 5) ],
    "rewards/otp_verify/ip" => [ %r{\A/api/v1/rewards/otp/verify#{REWARDS_PATH_END}}, positive_int_env("REWARDS_OTP_VERIFY_RATE_LIMIT", 10) ],
    "rewards/token_refresh/ip" => [ %r{\A/api/v1/rewards/token/refresh#{REWARDS_PATH_END}}, positive_int_env("REWARDS_TOKEN_REFRESH_RATE_LIMIT", 30) ],
    # QR claims: a member scanning a few cards in a row stays well under this, while guessing
    # 140-bit codes from one connection stops after a handful.
    "rewards/claims/ip" => [ %r{\A/api/v1/rewards/claims#{REWARDS_PATH_END}}, positive_int_env("REWARDS_CLAIM_RATE_LIMIT", 20) ]
  }.freeze
  # Catch-all for every other Rewards write (sign-out, account closure, any future route).
  REWARDS_WRITE_LIMIT = positive_int_env("REWARDS_WRITE_RATE_LIMIT", 30)
  REWARDS_PATH = %r{\A/api/v1/rewards(?:[/.]|\z)}

  def self.rewards_write?(req)
    !(req.get? || req.head? || req.options?) && path_of(req).match?(REWARDS_PATH)
  end

  REWARDS_THROTTLES.each do |name, (path_pattern, limit)|
    throttle(name, limit: limit, period: REWARDS_RATE_PERIOD) do |req|
      req.ip if req.post? && path_of(req).match?(path_pattern)
    end
  end

  # Codes asked for (signup or sign-in, by phone or email) from one connection in a day. Each one
  # can cost a text or an email, and the per-contact guards only see one number or address.
  REWARDS_CODE_SEND_PATH = %r{\A/api/v1/rewards/(?:signup|otp)#{REWARDS_PATH_END}}
  REWARDS_CODE_SENDS_PER_IP_PER_DAY = positive_int_env("REWARDS_CODE_SENDS_PER_IP_PER_DAY", 30)
  throttle("rewards/code_sends/ip/day", limit: proc { REWARDS_CODE_SENDS_PER_IP_PER_DAY }, period: 1.day) do |req|
    req.ip if req.post? && path_of(req).match?(REWARDS_CODE_SEND_PATH)
  end

  throttle("rewards/writes/ip", limit: REWARDS_WRITE_LIMIT, period: REWARDS_RATE_PERIOD) do |req|
    # Skip only what an endpoint throttle above already counted: a POST to one of its paths.
    endpoint_counted = req.post? && REWARDS_THROTTLES.values.any? { |(pattern, _)| path_of(req).match?(pattern) }
    req.ip if rewards_write?(req) && !endpoint_counted
  end

  self.throttled_responder = lambda do |request|
    match_data = request.env["rack.attack.match_data"] || {}
    period = match_data[:period].to_i
    retry_after = period.positive? ? period : 60

    headers = {
      "Content-Type" => "application/json; charset=utf-8",
      "Retry-After" => retry_after.to_s
    }
    body = {
      error: "rate_limited",
      code: "rate_limited",
      message: "Too many submissions from this connection. Please wait a few minutes and try again.",
      retry_after_seconds: retry_after
    }.to_json

    [ 429, headers, [ body ] ]
  end
end
