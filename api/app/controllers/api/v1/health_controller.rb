module Api
  module V1
    class HealthController < ApplicationController
      # The Solid Queue threads that must be beating for jobs to run: the worker runs them, the
      # dispatcher moves scheduled ones, and the scheduler enqueues config/recurring.yml.
      QUEUE_KINDS = %w[Worker Dispatcher Scheduler].freeze

      # The process is up. Touches nothing else, like GET /up (Render's health check): a database
      # blip doesn't restart a healthy web process, and polling it never wakes the database.
      def show
        render json: {
          status: "ok",
          platform_mode: PlatformMode.current,
          timestamp: Time.current.iso8601
        }, status: :ok
      end

      # GET /up/deep (D-25): the database answers SELECT 1; the
      # job queue's worker, dispatcher and scheduler have each sent a heartbeat within
      # SolidQueue.process_alive_threshold (5 minutes); and the job health check finished recently
      # (JobHealthCheck.healthy?, so a broken check or an alert that can't be sent shows here too).
      # 200 when all pass, 503 otherwise. The body says only "ok" or "fail" per check: no error
      # text, hosts or counts. With the database down the other checks aren't tried, so one
      # request waits on at most one database timeout. It queries the database, so it's polled at
      # most hourly (or by hand) and throttled to match (rack_attack.rb); the frequent uptime
      # monitor and Render's health check poll the database-free GET /up (api/README.md).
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
