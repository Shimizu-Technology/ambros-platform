class Rack::Attack
  # Baseline IP throttle; endpoint-specific OTP and form throttles are added in feature tickets.
  throttle("req/ip", limit: 300, period: 5.minutes) do |req|
    req.ip unless req.path == "/api/v1/health" || req.path == "/up"
  end

  # Careers online application submission throttle
  throttle(
    "careers/apply/ip",
    limit: proc { ENV.fetch("CAREERS_APPLY_RATE_LIMIT", 5).to_i },
    period: proc { ENV.fetch("CAREERS_APPLY_RATE_PERIOD_SECONDS", 600).to_i.seconds }
  ) do |req|
    req.ip if req.post? && req.path.match?(%r{\A/api/v1/public/jobs/[^/]+/applications(?:\.json)?/?\z})
  end

  self.throttled_responder = lambda do |req|
    match_data = req.env["rack.attack.match_data"] || {}
    period = match_data[:period].to_i
    retry_after = period.positive? ? period : 60

    body = {
      error: "rate_limited",
      code: "rate_limited",
      message: "Too many submissions from this connection. Please wait a few minutes and try again.",
      retry_after_seconds: retry_after
    }.to_json

    [
      429,
      {
        "Content-Type" => "application/json",
        "Retry-After" => retry_after.to_s
      },
      [ body ]
    ]
  end
end
