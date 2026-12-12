Rails.application.config.middleware.insert_before 0, Rack::Cors do
  # The Current Guam app, and only it, may send credentials (the Rewards refresh cookie) to the
  # Rewards routes: one exact origin from CURRENT_GUAM_APP_URL (RewardsAppOrigin), never a
  # wildcard. Rack::Cors uses the first block that matches both origin and path, so every other
  # origin, and every other path, falls through to the credential-free block below.
  allow do
    origins { |source, _env| RewardsAppOrigin.allowed?(source) }

    resource "/api/v1/rewards/*",
      headers: :any,
      methods: %i[get post put patch delete options head],
      credentials: true,
      expose: %w[X-Request-Id Content-Disposition X-Content-Type-Options]
  end

  allow do
    origins(*ENV.fetch("ALLOWED_ORIGINS", "http://localhost:5173,http://localhost:5174,http://localhost:5175").split(",").map(&:strip))

    resource "*",
      headers: :any,
      methods: %i[get post put patch delete options head],
      expose: %w[X-Request-Id Content-Disposition X-Content-Type-Options]
  end
end
