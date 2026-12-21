module Api
  module V1
    module Webhooks
      # ClickSend's inbound-SMS webhook: a member's reply to our number (SmsInboundKeyword has the
      # STOP, HELP and START rules). No sign-in: the secret token in the URL is the only way in
      # (ClicksendWebhook), read from the query string only (never a body field). A missing or short
      # secret refuses everything (503); a wrong token gets 401 and changes nothing, and past
      # CLICKSEND_WEBHOOK_FAILURE_LIMIT wrong tokens from one IP in the period, 429. A message already applied is acknowledged and changes nothing.
      # Nothing from the body (number, text) is logged; Rails filters from, to, body and token.
      #
      #   POST /api/v1/webhooks/clicksend/inbound?token=...
      class ClicksendController < ApplicationController
        def inbound
          case ClicksendWebhook.verify(token: request.query_parameters["token"])
          when :not_configured
            Rails.logger.error("[ClicksendWebhook] CLICKSEND_INBOUND_TOKEN is not set; message refused")
            return head :service_unavailable
          when :invalid
            if Rack::Attack.clicksend_webhook_failure!(request.ip) > Rack::Attack::CLICKSEND_WEBHOOK_FAILURE_LIMIT
              response.set_header("Retry-After", Rack::Attack::CLICKSEND_WEBHOOK_FAILURE_PERIOD.to_i.to_s)
              return head :too_many_requests
            end
            return head :unauthorized
          end

          outcome = SmsInboundKeyword.apply!(provider: "clicksend", provider_message_id: params[:message_id],
                                             from: params[:from], body: params[:body], received_at: params[:timestamp])
          Rails.logger.info("[ClicksendWebhook] inbound #{outcome}")
          render json: { ok: true }
        end
      end
    end
  end
end
