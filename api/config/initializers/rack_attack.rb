class Rack::Attack
  INQUIRY_THROTTLE_LIMIT = Integer(ENV.fetch("INQUIRY_RATE_LIMIT_MAX", "10"))
  INQUIRY_THROTTLE_PERIOD = Integer(ENV.fetch("INQUIRY_RATE_LIMIT_PERIOD_SECONDS", "600")).seconds

  # Baseline IP throttle; endpoint-specific OTP and form throttles are layered below.
  throttle("req/ip", limit: 300, period: 5.minutes) do |req|
    req.ip unless req.path == "/api/v1/health" || req.path == "/up"
  end

  throttle("public_inquiries/ip", limit: INQUIRY_THROTTLE_LIMIT, period: INQUIRY_THROTTLE_PERIOD) do |req|
    req.ip if req.post? && req.path == "/api/v1/public/inquiries"
  end

  self.throttled_responder = lambda do |request|
    match_data = request.env["rack.attack.match_data"] || {}
    retry_after = match_data[:period].to_i
    headers = {
      "Content-Type" => "application/json; charset=utf-8",
      "Retry-After" => (retry_after.positive? ? retry_after : 60).to_s
    }
    body = {
      error: "rate_limited",
      code: "rate_limited",
      message: "Too many requests. Please wait a few minutes and try again."
    }.to_json
    [ 429, headers, [ body ] ]
  end
end
