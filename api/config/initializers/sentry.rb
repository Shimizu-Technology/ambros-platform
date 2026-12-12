# Error tracking (D-24). Off unless SENTRY_DSN is set: no DSN, no Sentry.init, nothing leaves the
# server. Sentry's own personal-data collection is off (send_default_pii false: no bodies, cookies,
# user, query strings, job arguments or SQL values), and ErrorTrackingScrubber removes what's left
# (filter_parameters keys, emails, phone numbers, member and pickup codes, QR codes and tokens)
# from every event and breadcrumb before it's sent.
#
# SENTRY_DSN           the API project's DSN (Render, sync: false)
# SENTRY_ENVIRONMENT   optional; defaults to PLATFORM_MODE (preview or production)
# SENTRY_RELEASE       optional; defaults to Render's RENDER_GIT_COMMIT
if ENV["SENTRY_DSN"].to_s.strip.present?
  Sentry.init do |config|
    config.dsn = ENV["SENTRY_DSN"].strip
    config.environment = ENV["SENTRY_ENVIRONMENT"].to_s.strip.presence || ENV["PLATFORM_MODE"].to_s.strip.presence || Rails.env
    config.release = ENV["SENTRY_RELEASE"].to_s.strip.presence || ENV["RENDER_GIT_COMMIT"].to_s.strip.presence
    config.send_default_pii = false
    # Errors only: no performance tracing or local variables (Sentry Logs and profiling stay off by default).
    config.traces_sample_rate = nil
    config.include_local_variables = false
    config.breadcrumbs_logger = []
    config.before_send = ->(event, hint) { ErrorTrackingScrubber.event(event, hint) }
    config.before_breadcrumb = ->(crumb, hint) { ErrorTrackingScrubber.breadcrumb(crumb, hint) }
  end
end
