require "json"
require "net/http"
require "openssl"
require "uri"

# Reads HåfaPass's public upcoming-events list (`GET /api/v1/events`, `{ events: [...], meta: {...} }`).
# Short timeouts; never raises. Any network error, timeout, non-2xx answer or unexpected JSON is an
# outage, reported in the Result for the caller to log. Malformed single events are skipped.
class HafapassEventsFeed
  PER_PAGE = 50
  MAX_PAGES = 4
  OPEN_TIMEOUT = 3
  READ_TIMEOUT = 5
  NETWORK_ERRORS = [
    SocketError, Timeout::Error, IOError, EOFError, SystemCallError,
    Net::HTTPBadResponse, Net::ProtocolError, OpenSSL::SSL::SSLError
  ].freeze

  # status: :ok (events present), :empty (feed answered with none), :outage, :disabled (no base URL).
  Result = Data.define(:status, :events, :error)

  # `http_get` takes a URI and returns [status_code, body]; injectable for specs.
  def initialize(base_url: HafapassConfig.api_base_url, http_get: nil)
    @base_url = base_url
    @http_get = http_get || method(:default_http_get)
  end

  def fetch
    return Result.new(status: :disabled, events: [], error: nil) if @base_url.nil?

    events = []
    page = 1
    loop do
      code, body = @http_get.call(page_uri(page))
      return outage("http_#{code}") unless code.to_i.between?(200, 299)

      parsed = parse(body)
      return outage("unexpected_payload") if parsed.nil?

      events.concat(parsed[:events])
      next_page = parsed[:next_page]
      break if next_page.nil? || next_page <= page || page >= MAX_PAGES

      page = next_page
    end

    Result.new(status: events.empty? ? :empty : :ok, events: events, error: nil)
  rescue *NETWORK_ERRORS => e
    outage(e.class.name)
  end

  private

  def outage(error)
    Result.new(status: :outage, events: [], error: error)
  end

  def page_uri(page)
    URI.parse("#{@base_url}/api/v1/events?#{URI.encode_www_form(page: page, per_page: PER_PAGE)}")
  end

  def parse(body)
    data = JSON.parse(body.to_s)
    return nil unless data.is_a?(Hash) && data["events"].is_a?(Array)

    meta = data["meta"].is_a?(Hash) ? data["meta"] : {}
    next_page = meta["next_page"]
    {
      events: data["events"].select { |event| usable?(event) },
      next_page: next_page.is_a?(Integer) ? next_page : nil
    }
  rescue JSON::ParserError
    nil
  end

  def usable?(event)
    event.is_a?(Hash) &&
      (event["id"].is_a?(Integer) || event["id"].to_s.match?(/\A[A-Za-z0-9_-]{1,64}\z/)) &&
      event["title"].is_a?(String) && event["title"].strip.present? &&
      parse_time(event["starts_at"]).present?
  end

  def parse_time(value)
    Time.iso8601(value.to_s)
  rescue ArgumentError
    nil
  end

  def default_http_get(uri)
    http = Net::HTTP.new(uri.host, uri.port)
    http.use_ssl = uri.scheme == "https"
    http.open_timeout = OPEN_TIMEOUT
    http.read_timeout = READ_TIMEOUT
    http.write_timeout = READ_TIMEOUT
    request = Net::HTTP::Get.new(uri.request_uri)
    request["Accept"] = "application/json"
    request["Accept-Language"] = "en"
    response = http.request(request)
    [ response.code.to_i, response.body ]
  end
end
