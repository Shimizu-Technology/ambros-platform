module Api
  module V1
    module Webhooks
      # Resend's delivery webhook (slice N4; ResendWebhook has the rules). No sign-in: the Svix
      # signature over the raw body is the only way in. A forged, unsigned or old message is refused
      # with 401 and changes nothing; a replayed one is acknowledged and changes nothing. Nothing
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
