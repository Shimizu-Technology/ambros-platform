module ApiHosts
  def self.allowed(env: ENV)
    hosts = env.fetch("ALLOWED_API_HOSTS", "").split(",").map(&:strip).reject(&:empty?)
    hosts.unshift("ambros-api.shimizu-technology.com") if env["PLATFORM_MODE"].to_s.strip == "preview"
    # Rails disables host authorization entirely for an empty list.
    raise ArgumentError, "ALLOWED_API_HOSTS is required in production" if hosts.empty?

    hosts.uniq
  end
end
