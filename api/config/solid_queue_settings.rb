# Boot-time Solid Queue settings read from the environment (required by config/application.rb).
module SolidQueueSettings
  # How long a stopping worker waits for in-flight jobs before releasing them back to the queue,
  # where the next process runs them again. 20s is above the 8s HTTP budget of the Netlify rebuild
  # hook (3s open + 5s read) and below the 30s Render waits after SIGTERM before killing the process.
  DEFAULT_SHUTDOWN_TIMEOUT_SECONDS = 20

  module_function

  # Positive whole seconds only. Blank, zero, negative or non-integer values fall back to the
  # default rather than shortening (or disabling) the graceful drain on a typo.
  def shutdown_timeout_seconds(env = ENV)
    raw = env["SOLID_QUEUE_SHUTDOWN_TIMEOUT"].to_s.strip
    return DEFAULT_SHUTDOWN_TIMEOUT_SECONDS if raw.empty?

    value = Integer(raw, 10, exception: false)
    return value if value&.positive?

    warn "[SolidQueueSettings] Ignoring SOLID_QUEUE_SHUTDOWN_TIMEOUT=#{raw.inspect} " \
         "(must be a positive whole number of seconds); using #{DEFAULT_SHUTDOWN_TIMEOUT_SECONDS}."
    DEFAULT_SHUTDOWN_TIMEOUT_SECONDS
  end
end
