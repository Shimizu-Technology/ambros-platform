require "base64"
require "json"
require "net/http"
require "openssl"
require "uri"

# One ClickSend text (REST v3, POST /sms/send), following the house ClickSend guide's client:
# HTTP basic auth from CLICKSEND_USERNAME and CLICKSEND_API_KEY, short timeouts, one message per
# call. Never raises for network or protocol failures: callers get an SmsProviderResult.
#
# No retries, ever. ClickSend takes no idempotency key, so a second POST after a timeout could text
# the member the same code twice. A failed or ambiguous send is reported as failed; the member asks
# for a new code. SmsSender's unique sms_deliveries row is our own once-only guard, and
# `custom_string` carries its key so a message can be matched to our row in ClickSend's dashboard.
#
# Nothing ClickSend returns is logged or stored except its message id and a status word that
# matches SAFE_STATUS: the body of a refusal can echo the number or the text.
class ClicksendClient
  ENDPOINT = "https://rest.clicksend.com/v3/sms/send".freeze
  OPEN_TIMEOUT = 3
  READ_TIMEOUT = 8
  WRITE_TIMEOUT = 5
  SOURCE = "ambros-platform".freeze
  SAFE_STATUS = /\A[A-Z0-9_]{1,40}\z/
  NETWORK_ERRORS = [
    SocketError, Timeout::Error, IOError, EOFError,
    Errno::ECONNREFUSED, Errno::ECONNRESET, Errno::EHOSTUNREACH, Errno::ENETUNREACH,
    Net::HTTPBadResponse, OpenSSL::SSL::SSLError
  ].freeze

  def initialize(env: ENV)
    @username = env["CLICKSEND_USERNAME"].to_s.strip
    @api_key = env["CLICKSEND_API_KEY"].to_s.strip
    @sender = env["CLICKSEND_SENDER_ID"].to_s.strip
  end

  def name = "clicksend"

  def configured?
    @username.present? && @api_key.present?
  end

  # to: E.164. reference: our idempotency key, sent as custom_string.
  def send_sms(to:, body:, reference:)
    return SmsProviderResult.failed("missing_credentials") unless configured?

    response = post(payload(to: to, body: body, reference: reference))
    return SmsProviderResult.failed("http_#{response.code.to_i}") unless response.is_a?(Net::HTTPSuccess)

    parse(response.body)
  rescue *NETWORK_ERRORS => e
    # Timeout included: ClickSend may or may not have sent it. We never retry; see above.
    SmsProviderResult.failed(e.is_a?(Timeout::Error) ? "timeout" : "network_error")
  end

  private

  def payload(to:, body:, reference:)
    message = { source: SOURCE, body: body, to: to, custom_string: reference }
    # A US or Guam number only takes texts from a registered number (10DLC or toll-free), never an
    # alphanumeric sender. Blank: ClickSend uses the account's dedicated number.
    message[:from] = @sender if @sender.present?
    { messages: [ message ] }
  end

  def post(body)
    uri = URI.parse(ENDPOINT)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = true
    http.open_timeout = OPEN_TIMEOUT
    http.read_timeout = READ_TIMEOUT
    http.write_timeout = WRITE_TIMEOUT
    # One attempt: Net::HTTP retries idempotent verbs only, but say so explicitly.
    http.max_retries = 0

    request = Net::HTTP::Post.new(uri.request_uri)
    request["Authorization"] = "Basic #{Base64.strict_encode64("#{@username}:#{@api_key}")}"
    request["Content-Type"] = "application/json"
    request.body = JSON.generate(body)
    http.request(request)
  end

  # Accepted only when the call and its one message both say SUCCESS.
  def parse(raw)
    json = JSON.parse(raw.to_s)
    return SmsProviderResult.failed("unexpected_response") unless json.is_a?(Hash)

    message = json.dig("data", "messages", 0)
    message = {} unless message.is_a?(Hash)
    return SmsProviderResult.failed(safe(json["response_code"])) unless json["response_code"] == "SUCCESS"
    return SmsProviderResult.failed(safe(message["status"])) unless message["status"] == "SUCCESS"

    SmsProviderResult.new(delivered: true, status: "sent", message_id: safe_id(message["message_id"]))
  rescue JSON::ParserError
    SmsProviderResult.failed("unexpected_response")
  end

  def safe(value)
    value.to_s.match?(SAFE_STATUS) ? value.to_s.downcase : "provider_error"
  end

  def safe_id(value)
    value.to_s.match?(/\A[A-Za-z0-9-]{1,64}\z/) ? value.to_s : nil
  end
end
