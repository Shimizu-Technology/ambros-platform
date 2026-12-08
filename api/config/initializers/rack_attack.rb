class Rack::Attack
  INQUIRY_THROTTLE_LIMIT = Integer(ENV.fetch("INQUIRY_RATE_LIMIT_MAX", "10"))
  INQUIRY_THROTTLE_PERIOD = Integer(ENV.fetch("INQUIRY_RATE_LIMIT_PERIOD_SECONDS", "600")).seconds

  # Baseline IP throttle; endpoint-specific OTP and form throttles are layered below.
  throttle("req/ip", limit: 300, period: 5.minutes) do |req|
    req.ip unless req.path == "/api/v1/health" || req.path == "/up"
  end

  # Public 5-door inquiry submission throttle
  throttle("public_inquiries/ip", limit: INQUIRY_THROTTLE_LIMIT, period: INQUIRY_THROTTLE_PERIOD) do |req|
    req.ip if req.post? && req.path.match?(%r{\A/api/v1/public/inquiries(?:\.json)?/?\z})
  end

  # Careers online application submission throttle
  throttle(
    "careers/apply/ip",
    limit: proc { ENV.fetch("CAREERS_APPLY_RATE_LIMIT", 5).to_i },
    period: proc { ENV.fetch("CAREERS_APPLY_RATE_PERIOD_SECONDS", 600).to_i.seconds }
  ) do |req|
    req.ip if req.post? && req.path.match?(%r{\A/api/v1/public/jobs/[^/]+/applications(?:\.json)?/?\z})
  end

  # Careers private applicant document upload-token throttle
  throttle(
    "careers/upload_tokens/ip",
    limit: proc { ENV.fetch("CAREERS_UPLOAD_TOKEN_RATE_LIMIT", 15).to_i },
    period: proc { ENV.fetch("CAREERS_UPLOAD_TOKEN_RATE_PERIOD_SECONDS", 600).to_i.seconds }
  ) do |req|
    req.ip if req.post? && req.path.match?(%r{\A/api/v1/public/jobs/[^/]+/upload_tokens(?:\.json)?/?\z})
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
