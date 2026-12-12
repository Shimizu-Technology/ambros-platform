module Api
  module V1
    class HealthController < ApplicationController
      # The Solid Queue threads that must be beating for jobs to run: the worker runs them, the
      # dispatcher moves scheduled ones, and the scheduler enqueues config/recurring.yml.
      QUEUE_KINDS = %w[Worker Dispatcher Scheduler].freeze

      # Render's health check: the process is up. Touches nothing else, so a database blip
      # doesn't make Render restart a healthy web process.
      def show
        render json: {
          status: "ok",
          platform_mode: PlatformMode.current,
          timestamp: Time.current.iso8601
        }, status: :ok
      end

      # GET /up/deep (D-25), for the external uptime monitor: the database answers SELECT 1, and
      # the job queue's worker, dispatcher and scheduler have each sent a heartbeat within
      # SolidQueue.process_alive_threshold (5 minutes). 200 when both pass, 503 otherwise. The body
      # says only "ok" or "fail" per check: no error text, hosts or counts.
      def deep
        checks = { database: check { database_ok? }, queue: check { queue_ok? } }
        healthy = checks.values.all?("ok")
        response.headers["Cache-Control"] = "no-store"
        render json: { status: healthy ? "ok" : "fail", checks: checks },
               status: healthy ? :ok : :service_unavailable
      end

      private

      def check
        yield ? "ok" : "fail"
      rescue StandardError => e
        Rails.logger.warn("[health/deep] check failed: #{e.class}")
        "fail"
      end

      def database_ok?
        ActiveRecord::Base.connection.select_value("SELECT 1").to_i == 1
      end

      def queue_ok?
        alive = SolidQueue::Process.where(last_heartbeat_at: SolidQueue.process_alive_threshold.ago..)
                                   .distinct.pluck(:kind)
        (QUEUE_KINDS - alive).empty?
      end
    end
  end
end
