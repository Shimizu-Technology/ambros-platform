require "net/http"
require "securerandom"
require "uri"

# One pending wake-up and one Guam-day counter, shared by web, worker and rake processes.
class NetlifyRebuildHookService
  ALLOWED_HOST = "api.netlify.com".freeze
  DEBOUNCE = 15.minutes
  DEFAULT_DAILY_CAP = 2
  STATE_KEY = "netlify_rebuild_hook:ambros:state".freeze
  OPEN_TIMEOUT_SECONDS = 3
  READ_TIMEOUT_SECONDS = 5

  class_attribute :http_poster, default: nil

  # An import can flush only its own committed changes, never an unrelated admin save.
  class Import < ActiveSupport::CurrentAttributes
    attribute :id, :result
  end

  class << self
    def trigger_debounced(reason:, env: ENV)
      return skipped(:irrelevant) unless %w[SiteSetting MediaAsset].include?(reason)

      uri = hook_uri(env)
      return skipped(uri) if uri.is_a?(Symbol)

      result = with_state do |state|
        now = Time.current
        due_at = now + DEBOUNCE
        state[:reason] = reason
        state[:import_id] = Import.id
        # During the last 15 minutes of a capped day, keep the same 00:15 catch-up.
        if capped?(state, due_at, env) || (guam_day(now) != guam_day(due_at) && capped?(state, now, env))
          next skipped(defer_capped!(state, now, env))
        end

        state[:due_at] = due_at.to_f
        schedule!(state) unless scheduled?(state)
        { triggered: true, status: :enqueued, trigger_token: state[:job_token] }
      end
      Import.result = result if Import.id
      result
    rescue StandardError => e
      result = failure(e)
      Import.result = result if Import.id
      result
    end

    def execute_debounced(trigger_token:, env: ENV)
      execute(job_token: trigger_token, env: env)
    end

    def rebuild_after_import(reason:, env: ENV)
      import_id = SecureRandom.uuid
      result = Import.set(id: import_id, result: nil) do
        yield
        Import.result
      end
      return result if result && !result[:triggered]

      execute(import_id: import_id, reason: reason, env: env)
    end

    def reset_debounce_state!
      DebounceToken.where(key: STATE_KEY).delete_all
    end

    private

    # Solid Queue runs in the primary database. Enqueue and token changes commit together.
    # The fixed key bounds storage and FOR UPDATE serializes even the first two contenders.
    def with_state
      DebounceToken.transaction do
        DebounceToken.insert_all([ { key: STATE_KEY, token: "{}" } ], unique_by: :key)
        row = DebounceToken.lock.find_by!(key: STATE_KEY)
        state = JSON.parse(row.token, symbolize_names: true)
        result = yield state
        row.update!(token: state.to_json)
        result
      end
    end

    # A discarded or failed wake-up must not prevent the next save from scheduling one.
    # Only the production adapter supplies a Solid Queue row ID.
    def scheduled?(state)
      return false unless state[:job_token]
      return true unless state[:queue_id]

      SolidQueue::Job.where.missing(:failed_execution).exists?(id: state[:queue_id], finished_at: nil)
    end

    def schedule!(state)
      state[:job_token] = SecureRandom.uuid
      job = NetlifyRebuildHookJob.set(wait_until: Time.at(state.fetch(:due_at)))
                                .perform_later(trigger_token: state[:job_token])
      raise ActiveJob::EnqueueError unless job

      state[:queue_id] = job.provider_job_id
    end

    def execute(env:, job_token: nil, import_id: nil, reason: nil)
      uri = hook_uri(env)
      return skipped(uri) if import_id && uri.is_a?(Symbol)

      pending = claim(job_token, import_id, uri, env)
      return skipped(pending) if pending.is_a?(Symbol)

      result = deliver(uri, reason || pending.fetch(:reason))
      restore_import(pending) if import_id && !result[:triggered]
      result
    rescue StandardError => e
      failure(e)
    end

    def claim(job_token, import_id, uri, env)
      with_state do |state|
        if import_id
          next :unchanged unless import_id == state[:import_id]
        else
          next :superseded unless job_token.present? && job_token == state[:job_token]

          state.delete(:job_token)
          state.delete(:queue_id)
        end

        next :superseded unless state[:due_at]

        now = Time.current
        if uri.is_a?(Symbol)
          state.except!(:due_at, :reason, :import_id)
          next uri
        end
        next defer_capped!(state, now, env) if capped?(state, now, env)

        if !import_id && state[:due_at] > now.to_f
          schedule!(state)
          next :rescheduled
        end

        # Reserve before HTTP. Even a timeout may mean Netlify accepted the request.
        state[:attempts] = attempts_on(state, now) + 1
        state[:day] = guam_day(now)
        state.extract!(:due_at, :reason, :import_id)
      end
    end

    def deliver(uri, reason)
      http_status = post_hook!(uri, reason: reason)
      return http_error_result(http_status) unless success_status?(http_status)

      { triggered: true, status: :ok }
    # Only connection failures known to precede the POST can use the import fallback.
    # Let execute handle ambiguous failures (including read/write timeouts) without retrying.
    rescue Net::OpenTimeout, SocketError, Errno::ECONNREFUSED, Errno::EHOSTUNREACH, Errno::ENETUNREACH => e
      failure(e)
    end

    def restore_import(claim)
      with_state do |state|
        next if state[:due_at]

        state.merge!(claim)
        schedule!(state) unless scheduled?(state)
      end
    end

    def guam_day(time)
      time.in_time_zone("Pacific/Guam").to_date.iso8601
    end

    def attempts_on(state, time)
      state[:day] == guam_day(time) ? state.fetch(:attempts) : 0
    end

    def daily_cap(env)
      limit = Integer(env["NETLIFY_AMBROS_DAILY_CAP"], 10, exception: false)
      limit && limit >= 0 ? limit : DEFAULT_DAILY_CAP
    end

    def capped?(state, time, env)
      attempts_on(state, time) >= daily_cap(env)
    end

    def defer_capped!(state, now, env)
      limit = daily_cap(env)
      Rails.logger.warn("[NetlifyRebuildHookService] Daily cap #{limit} reached for #{guam_day(now)} Pacific/Guam")
      if limit.zero?
        state.except!(:due_at, :reason, :import_id)
        return :capped
      end

      tomorrow = now.in_time_zone("Pacific/Guam").tomorrow.beginning_of_day
      state[:due_at] = (tomorrow + DEBOUNCE).to_f
      schedule!(state) unless scheduled?(state)
      :deferred
    end

    def skipped(status)
      { triggered: false, status: status }
    end

    def failure(error)
      Rails.logger.error("[NetlifyRebuildHookService] Rebuild hook failed: #{error.class}")
      skipped(:error).merge(error_class: error.class.name)
    end

    def hook_uri(env)
      raw_url = env["NETLIFY_AMBROS_BUILD_HOOK_URL"].to_s.strip
      return :unconfigured if raw_url.empty?

      uri = parse_and_validate_url(raw_url)
      return uri if uri

      Rails.logger.warn("[NetlifyRebuildHookService] Ignored invalid build hook URL host/scheme")
      :invalid_url
    end

    def parse_and_validate_url(raw_url)
      uri = URI.parse(raw_url)
      return nil unless uri.is_a?(URI::HTTPS)
      return nil unless uri.host.to_s.downcase == ALLOWED_HOST
      return nil if uri.path.to_s.strip.empty? || uri.path == "/"

      uri
    rescue URI::InvalidURIError
      nil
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
