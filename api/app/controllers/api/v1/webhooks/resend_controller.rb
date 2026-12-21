module Api
  module V1
    module Webhooks
      # Resend's delivery webhook (slice N4; ResendWebhook has the rules). No sign-in: the Svix
      # signature over the raw body is the only way in. A forged, unsigned or old message is refused
      # with 401 (429 once an IP has sent too many) and changes nothing; a replayed one is
      # acknowledged and changes nothing. A missing or malformed secret refuses everything (503). Nothing
      # from the body (addresses, subjects) is logged.
      #
      #   POST /api/v1/webhooks/resend
      class ResendController < ApplicationController
        def create
          body = request.raw_post.to_s
          verdict = ResendWebhook.verify(id: request.headers["svix-id"], timestamp: request.headers["svix-timestamp"],
                                         signatures: request.headers["svix-signature"], body: body)
          case verdict
          when :not_configured
            Rails.logger.error("[ResendWebhook] RESEND_WEBHOOK_SECRET is not set; message refused")
            return head :service_unavailable
          when :invalid
            if Rack::Attack.resend_webhook_failure!(request.remote_ip) > Rack::Attack::RESEND_WEBHOOK_FAILURE_LIMIT
              response.set_header("Retry-After", Rack::Attack::RESEND_WEBHOOK_FAILURE_PERIOD.to_i.to_s)
              return head :too_many_requests
            end
            return head :unauthorized
          end

          payload = JSON.parse(body)
          return head :bad_request unless payload.is_a?(Hash)

          outcome = ResendWebhook.apply!(id: request.headers["svix-id"], payload: payload)
          Rails.logger.info("[ResendWebhook] #{payload['type'].to_s.first(40)} #{outcome}")
          render json: { ok: true, outcome: outcome }
        rescue JSON::ParserError
          head :bad_request
        end
      end
    end
  end
end
