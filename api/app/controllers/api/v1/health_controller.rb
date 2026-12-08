module Api
  module V1
    class HealthController < ApplicationController
      def show
        render json: {
          status: "ok",
          platform_mode: PlatformMode.current,
          timestamp: Time.current.iso8601
        }, status: :ok
      end
    end
  end
end
