require "json"
require "net/http"
require "openssl"
require "uri"

# One Resend POST used by every transactional sender. Never raises for network or protocol
# failures; callers get a Response and decide what a failed send means for them.
class ResendEmailClient
  ENDPOINT = "https://api.resend.com/emails".freeze
  NETWORK_ERRORS = [
    SocketError, Timeout::Error, IOError, EOFError,
    Errno::ECONNREFUSED, Errno::ECONNRESET, Errno::EHOSTUNREACH, Errno::ENETUNREACH,
    Net::HTTPBadResponse, OpenSSL::SSL::SSLError
  ].freeze

  # status: "delivered", "rejected_http_<code>" or "network_error". error_name: Resend's error
  # `name` from a refused request's body (for example "concurrent_idempotent_requests"), or nil.
  Response = Data.define(:delivered, :status, :message_id, :error_class, :error_name) do
    def initialize(delivered:, status:, message_id:, error_class:, error_name: nil)
      super
    end
  end

  # idempotency_key: Resend's Idempotency-Key header. A repeat POST with the same key within a day
  # returns the first result instead of sending again (staff alerts retry after network errors).
  def self.post(envelope:, api_key:, open_timeout: 5, read_timeout: 10, idempotency_key: nil)
    uri = URI.parse(ENDPOINT)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = (uri.scheme == "https")
    http.open_timeout = open_timeout
    http.read_timeout = read_timeout

    request = Net::HTTP::Post.new(uri.request_uri)
    request["Authorization"] = "Bearer #{api_key}"
    request["Content-Type"] = "application/json"
    request["Idempotency-Key"] = idempotency_key if idempotency_key.present?
    # html is sent only when a sender built one (StaffInviteEmail); text-only senders are unchanged.
    payload = envelope.slice(:from, :to, :subject, :text)
    payload[:html] = envelope[:html] if envelope[:html].present?
    # Extra mail headers (slice N3: List-Unsubscribe and List-Unsubscribe-Post on marketing email).
    payload[:headers] = envelope[:headers] if envelope[:headers].present?
    request.body = JSON.generate(payload)

    response = http.request(request)
    if response.is_a?(Net::HTTPSuccess)
      Response.new(delivered: true, status: "delivered", message_id: parse_id(response.body), error_class: nil)
    else
      Response.new(delivered: false, status: "rejected_http_#{response.code}", message_id: nil, error_class: nil,
                   error_name: parse_error_name(response.body))
    end
  rescue *NETWORK_ERRORS => e
    Response.new(delivered: false, status: "network_error", message_id: nil, error_class: e.class.name)
  end

  def self.parse_error_name(body)
    return nil if body.blank?

    parsed = JSON.parse(body)
    name = parsed["name"] if parsed.is_a?(Hash)
    name.is_a?(String) ? name.strip.presence : nil
  rescue JSON::ParserError
    nil
  end

  def self.parse_id(body)
    return nil if body.blank?

    parsed = JSON.parse(body)
    parsed.is_a?(Hash) ? parsed["id"]&.to_s.presence : nil
  rescue JSON::ParserError
    nil
  end
end
