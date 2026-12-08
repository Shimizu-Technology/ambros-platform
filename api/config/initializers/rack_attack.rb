class Rack::Attack
  # Baseline IP throttle; endpoint-specific OTP and form throttles are added in feature tickets.
  throttle("req/ip", limit: 300, period: 5.minutes) do |req|
    req.ip unless req.path == "/api/v1/health" || req.path == "/up"
  end
end
