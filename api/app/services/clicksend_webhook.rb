require "digest"

# Who may call ClickSend's inbound-SMS webhook (Api::V1::Webhooks::ClicksendController).
#
# ClickSend's inbound rules POST to a URL we give them and, as far as its docs show, sign nothing.
# So the URL carries a long random secret, `?token=<CLICKSEND_INBOUND_TOKEN>`, set on the ClickSend
# inbound rule and in the API's environment. The token is compared in constant time; Rails filters
# `token` out of request logs (filter_parameter_logging). A token shorter than MIN_TOKEN_LENGTH
# (or unset) refuses everything with 503, so a weak or forgotten secret never opens the endpoint.
module ClicksendWebhook
  MIN_TOKEN_LENGTH = 32

  module_function

  # :ok, :not_configured or :invalid.
  def verify(token:, env: ENV)
    expected = env["CLICKSEND_INBOUND_TOKEN"].to_s.strip
    return :not_configured if expected.length < MIN_TOKEN_LENGTH
    return :invalid if token.blank?

    # Digests first, so the comparison doesn't leak the secret's length.
    same = ActiveSupport::SecurityUtils.secure_compare(Digest::SHA256.hexdigest(token.to_s), Digest::SHA256.hexdigest(expected))
    same ? :ok : :invalid
  end
end
