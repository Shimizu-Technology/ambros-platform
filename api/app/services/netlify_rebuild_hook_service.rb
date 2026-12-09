require "net/http"
require "securerandom"
require "uri"

# Async trailing-debounce trigger for the Ambros Netlify static rebuild hook.
#
# Phase 1 note:
#   Phase 1 prerendered division shells (`/brands/beer`, `/brands/wine`,
#   `/brands/liquor`, `/brands/tobacco`) are static HTML shells while live CMS
#   records hydrate from the public API. Data-driven prerendering (e.g., per-brand
#   or per-branch static shells) expands in later phases, and this debounced build
#   hook ensures static shells stay fresh without blocking admin mutations.
#
# Trailing debounce semantics:
#   `after_commit` calls `trigger_debounced`, which NEVER makes a synchronous HTTP
#   request inside the admin web request. Instead it stores a unique trigger token
#   in `Rails.cache` (with an in-process mutex fallback when using `:null_store` in
#   tests) and schedules `NetlifyRebuildHookJob` 60 seconds later. When each job
#   runs, `execute_debounced` posts to Netlify ONLY if its `trigger_token` still
#   matches the latest token in cache — coalescing bursts of edits while guaranteeing
#   the final edit always triggers a rebuild.
#
# Solid Queue: the scheduled jobs persist in `solid_queue_jobs` and run on the
# Solid Queue worker threads inside the same Puma process (config/puma.rb, async
# mode), so they read the same Rails.cache (production: the instance's file store)
# that the web request wrote the token to. A deploy replaces the instance and its
# cache, so a job whose token was written before the deploy no-ops as superseded;
# the next CMS edit (or `execute_now`) rebuilds.
class NetlifyRebuildHookService
  ALLOWED_HOST = "api.netlify.com".freeze
  DEFAULT_DEBOUNCE_SECONDS = 60
  TOKEN_CACHE_KEY = "netlify_rebuild_hook:ambros:latest_trigger_token".freeze
  MIN_TOKEN_TTL_SECONDS = 300
  OPEN_TIMEOUT_SECONDS = 3
  READ_TIMEOUT_SECONDS = 5

  class_attribute :http_poster, default: nil
  class_attribute :clock, default: nil

  @mutex = Mutex.new
  @latest_trigger_token = nil

  class << self
    def trigger_debounced(reason: nil, env: ENV, debounce_seconds: DEFAULT_DEBOUNCE_SECONDS)
      raw_url = env["NETLIFY_AMBROS_BUILD_HOOK_URL"].to_s.strip
      return { triggered: false, status: :unconfigured } if raw_url.empty?

      uri = parse_and_validate_url(raw_url)
      if uri.nil?
        Rails.logger.warn("[NetlifyRebuildHookService] Ignored invalid build hook URL host/scheme")
        return { triggered: false, status: :invalid_url }
      end

      wait_seconds = [ debounce_seconds.to_f, 0.0 ].max
      token = generate_trigger_token
      write_latest_trigger_token(token, debounce_seconds: wait_seconds)

      NetlifyRebuildHookJob
        .set(wait: wait_seconds.seconds)
        .perform_later(trigger_token: token, trigger_reason: reason.to_s.presence)

      { triggered: true, status: :enqueued, trigger_token: token }
    rescue StandardError => e
      Rails.logger.error("[NetlifyRebuildHookService] Rebuild hook enqueue failed: #{e.class}")
      { triggered: false, status: :error, error_class: e.class.name }
    end

    def execute_debounced(trigger_token:, reason: nil, env: ENV)
      raw_url = env["NETLIFY_AMBROS_BUILD_HOOK_URL"].to_s.strip
      return { triggered: false, status: :unconfigured } if raw_url.empty?

      uri = parse_and_validate_url(raw_url)
      if uri.nil?
        Rails.logger.warn("[NetlifyRebuildHookService] Ignored invalid build hook URL host/scheme")
        return { triggered: false, status: :invalid_url }
      end

      latest_token = read_latest_trigger_token
      if latest_token.blank? || latest_token != trigger_token.to_s
        return { triggered: false, status: :superseded }
      end

      http_status = post_hook!(uri, reason: reason)
      return http_error_result(http_status) unless success_status?(http_status)

      clear_latest_trigger_token_if_matches!(trigger_token.to_s)
      { triggered: true, status: :ok }
    rescue StandardError => e
      Rails.logger.error("[NetlifyRebuildHookService] Rebuild hook failed: #{e.class}")
      { triggered: false, status: :error, error_class: e.class.name }
    end

    # Synchronous, undebounced rebuild for one-off processes (rake tasks run as Render jobs).
    # A one-off job runs no Solid Queue worker, and the debounced `NetlifyRebuildHookJob` it
    # enqueues is later run by the web service, whose Rails.cache never saw this process's
    # trigger token, so that job no-ops as superseded. Seed loads and content imports call this
    # at the end instead. It also supersedes any debounced trigger still pending in this
    # process's cache, so a queued job that does see it does not fire a second, redundant build.
    def execute_now(reason: nil, env: ENV)
      raw_url = env["NETLIFY_AMBROS_BUILD_HOOK_URL"].to_s.strip
      return { triggered: false, status: :unconfigured } if raw_url.empty?

      uri = parse_and_validate_url(raw_url)
      if uri.nil?
        Rails.logger.warn("[NetlifyRebuildHookService] Ignored invalid build hook URL host/scheme")
        return { triggered: false, status: :invalid_url }
      end

      # Snapshot the pending debounced token first: it is cleared only when the build hook
      # accepted this rebuild and no newer edit has queued another one in the meantime.
      pending_token = read_latest_trigger_token
      http_status = post_hook!(uri, reason: reason)
      return http_error_result(http_status) unless success_status?(http_status)

      clear_latest_trigger_token_if_matches!(pending_token.to_s) if pending_token.present?
      { triggered: true, status: :ok }
    rescue StandardError => e
      Rails.logger.error("[NetlifyRebuildHookService] Rebuild hook failed: #{e.class}")
      { triggered: false, status: :error, error_class: e.class.name }
    end

    def reset_debounce_state!
      @mutex.synchronize do
        @latest_trigger_token = nil
      end
      Rails.cache.delete(TOKEN_CACHE_KEY) unless null_cache_store?
    rescue StandardError
      nil
    end

    private

    def parse_and_validate_url(raw_url)
      uri = URI.parse(raw_url)
      return nil unless uri.is_a?(URI::HTTPS)
      return nil unless uri.host.to_s.downcase == ALLOWED_HOST
      return nil if uri.path.to_s.strip.empty? || uri.path == "/"

      uri
    rescue URI::InvalidURIError
      nil
    end

    def generate_trigger_token
      timestamp_ms =
        if clock
          (clock.call.to_f * 1000).to_i
        else
          (Time.current.to_f * 1000).to_i
        end
      "#{timestamp_ms}-#{SecureRandom.hex(8)}"
    end

    def null_cache_store?
      !defined?(Rails.cache) || Rails.cache.nil? || Rails.cache.is_a?(ActiveSupport::Cache::NullStore)
    end

    def write_latest_trigger_token(token, debounce_seconds:)
      ttl_seconds = [ (debounce_seconds.to_f * 5).ceil, MIN_TOKEN_TTL_SECONDS ].max

      if null_cache_store?
        @mutex.synchronize { @latest_trigger_token = token }
      else
        Rails.cache.write(TOKEN_CACHE_KEY, token, expires_in: ttl_seconds.seconds)
      end
    end

    def read_latest_trigger_token
      if null_cache_store?
        @mutex.synchronize { @latest_trigger_token }
      else
        Rails.cache.read(TOKEN_CACHE_KEY)
      end
    end

    def clear_latest_trigger_token_if_matches!(token)
      if null_cache_store?
        @mutex.synchronize do
          @latest_trigger_token = nil if @latest_trigger_token == token
        end
      elsif Rails.cache.read(TOKEN_CACHE_KEY) == token
        Rails.cache.delete(TOKEN_CACHE_KEY)
      end
    end

    def success_status?(http_status)
      http_status.is_a?(Integer) && http_status.between?(200, 299)
    end

    def http_error_result(http_status)
      Rails.logger.warn("[NetlifyRebuildHookService] Non-2xx hook response: #{http_status}")
      { triggered: false, status: :http_error, http_status: http_status }
    end

    # Returns the HTTP status code. A test poster that returns no Integer counts as a 200.
    def post_hook!(uri, reason:)
      if http_poster
        result = http_poster.call(uri: uri, reason: reason)
        return result.is_a?(Integer) ? result : 200
      end

      http = Net::HTTP.new(uri.host, uri.port)
      http.use_ssl = true
      http.open_timeout = OPEN_TIMEOUT_SECONDS
      http.read_timeout = READ_TIMEOUT_SECONDS

      request = Net::HTTP::Post.new(uri.request_uri)
      request["Content-Type"] = "application/json"
      request.body = "{}"

      http.request(request).code.to_i
    end
  end
end
