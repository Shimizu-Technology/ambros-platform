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

      # GET /up/deep (D-25), for the external uptime monitor: the database answers SELECT 1; the
      # job queue's worker, dispatcher and scheduler have each sent a heartbeat within
      # SolidQueue.process_alive_threshold (5 minutes); and the job health check finished recently
      # (JobHealthCheck.healthy?, so a broken check or an alert that can't be sent shows here too).
      # 200 when all pass, 503 otherwise. The body says only "ok" or "fail" per check: no error
      # text, hosts or counts. With the database down the other checks aren't tried, so one
      # request waits on at most one database timeout. Throttled on its own (rack_attack.rb).
      def deep
        database = check { database_ok? }
        checks = if database == "ok"
          { database: database, queue: check { queue_ok? }, job_health: check { JobHealthCheck.healthy? } }
        else
          { database: database, queue: "fail", job_health: "fail" }
        end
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
