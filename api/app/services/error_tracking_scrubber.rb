require "uri"

# Strips personal data and secrets from everything the API sends to Sentry (D-24). The initializer
# (config/initializers/sentry.rb) runs .event as before_send and .breadcrumb as before_breadcrumb.
# The same rules run in the three web apps (packages/error-tracking/src/scrub.ts), so a change
# here belongs there too.
#
# What goes:
# - request bodies, cookies and the user (Sentry's own PII switch is off as well);
# - request headers other than a short list of harmless ones;
# - any key Rails' filter_parameters names (config/initializers/filter_parameter_logging.rb), in
#   query strings, URL fragments, extra data, contexts and tags, plus job arguments;
# - inside any text (messages, exception messages, URLs, breadcrumbs): the printed-QR path
#   (/s/{code}) and #code= fragments, emails, phone numbers, member codes (CGR-...), pickup codes
#   (CG-...), QR tokens, bearer tokens, JWTs and other long opaque tokens.
module ErrorTrackingScrubber
  FILTERED = "[Filtered]".freeze

  KEPT_HEADERS = %w[Accept Accept-Language Content-Type Content-Length Host User-Agent X-Request-Id].freeze
  # Keys always dropped wherever they appear (on top of filter_parameters): job arguments can hold
  # ids, seals and addresses, and request data is a body.
  DROPPED_KEYS = %w[arguments args data cookies body].freeze
  MAX_DEPTH = 8

  # Applied in order. The same patterns, in the same order, are in packages/error-tracking/src/scrub.ts,
  # and both specs run packages/error-tracking/scrub-vectors.json. No lookbehind (older Safari can't
  # parse it); a captured leading character is put back instead.
  TEXT_RULES = [
    # The printed-QR short link, and signed or personal path segments: unsubscribe and email
    # confirmation tokens, and a member's admin page (not its lookup or export routes).
    [ %r{/s/[^/?#\s"']+}, "/s/#{FILTERED}" ],
    [ %r{(/(?:unsubscribe|email_confirmation|members)/)(?!lookup\b|export\.csv)[^/?#\s"']+}i, "\\1#{FILTERED}" ],
    # Query and fragment values whose key is a search box (q), a member code or looks secret or
    # personal (S3 presigned URLs included). Before the email and phone rules, so the whole value goes.
    [ /([?&#;](?:q|[\w.-]*(?:token|secret|signature|credential|password|key|otp|email|phone|code|member|name))=)[^&#\s"']*/i,
      "\\1#{FILTERED}" ],
    [ /\bBearer\s+[^\s"',]+/i, "Bearer #{FILTERED}" ],
    [ /\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*/, "[jwt]" ],
    # Emails, plain or URL-encoded (%40).
    [ /[A-Z0-9._%+-]+(?:@|%40)[A-Z0-9.-]+\.[A-Z]{2,}/i, "[email]" ],
    # Member and pickup codes, typed with a dash, a space or nothing.
    [ /\bCGR[\s-]?[A-Z0-9]{10}\b/i, "[member code]" ],
    [ /\bCG[\s-]?[A-Z0-9]{6}\b/i, "[pickup code]" ],
    # A QR token in 7 groups of 4 from its Crockford alphabet (no I, L, O or U), with a digit in it
    # so plain words stay. Dash-grouped as printed; space-grouped as typed, where up to 3 letter-only
    # 4-letter words in front can be skipped and a following word without a digit ("sent", "data")
    # ends the token instead of shifting it. Bounded, so long text stays linear.
    [ /\b(?=[A-Z0-9-]{0,33}\d)(?:[0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}\b/i, "[token]" ],
    [ /\b((?:[A-HJKMNP-TV-Z]{4}\s){0,3}?)(?=[A-Z\s]{0,33}\d)(?:[0-9A-HJKMNP-TV-Z]{4}\s){6}[0-9A-HJKMNP-TV-Z]{4}\b(?!\s(?=[A-Z]{0,3}\d)[0-9A-HJKMNP-TV-Z]{4}\b)/i,
      "\\1[token]" ],
    # Long opaque strings: 20+ letters and digits mixed (QR tokens, API keys), or 32+ base64url
    # characters with upper case, lower case and digits (session and refresh tokens). Plain
    # snake_case names, such as table names, stay readable.
    [ /\b(?=[A-Za-z]*\d)(?=\d*[A-Za-z])[A-Za-z0-9]{20,}\b/, "[token]" ],
    [ /(^|[^\w-])(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{32,}(?![\w-])/, "\\1[token]" ],
    # Phone numbers: E.164 (+ or %2B), 7 to 11 digits written with spaces, dots, dashes or brackets,
    # and 10 or 11 bare digits. A sentence-ending period or a "tel:" in front doesn't stop a match;
    # a decimal or version (".5", "3.3.14") does.
    [ /(?:\+|%2B)\d[\d\s().-]{6,17}\d/i, "[phone]" ],
    [ /(^|[^\w.])(?:\(?\d{3}\)?[\s.-]?)?\d{3}[\s.-]\d{4}(?!\w|[.-]\d)/, "\\1[phone]" ],
    [ %r{(^|[^\w./-])\d{10,11}(?!\w|[.-]\d)}, "\\1[phone]" ]
  ].freeze

  module_function

  # Sentry before_send. Returns the event, scrubbed in place.
  def event(event, _hint = nil)
    scrub_request(event.request) if event.respond_to?(:request) && event.request
    event.user = {} if event.respond_to?(:user=)
    event.message = text(event.message) if event.respond_to?(:message=) && event.message.is_a?(String)
    if event.respond_to?(:transaction=) && event.transaction.is_a?(String)
      event.transaction = text(event.transaction)
    end
    Array(event.exception&.values).each { |single| single.value = text(single.value) } if event.respond_to?(:exception)
    event.extra = value(event.extra) if event.respond_to?(:extra=)
    event.contexts = contexts(event.contexts) if event.respond_to?(:contexts=) && event.contexts.is_a?(Hash)
    event.tags = value(event.tags) if event.respond_to?(:tags=)
    scrub_breadcrumbs(event)
    event
  end

  # Sentry before_breadcrumb. Returns the breadcrumb, scrubbed in place.
  def breadcrumb(crumb, _hint = nil)
    crumb.message = text(crumb.message) if crumb.message.is_a?(String)
    crumb.data = value(crumb.data) if crumb.data
    crumb
  end

  def text(string)
    return string unless string.is_a?(String)

    TEXT_RULES.reduce(string.dup) { |out, (pattern, replacement)| out.gsub(pattern, replacement) }
  end

  # Recursively filters a hash, array or string: filter_parameters keys and DROPPED_KEYS become
  # [Filtered], and every string goes through .text.
  def value(object, depth = 0)
    return FILTERED if depth > MAX_DEPTH

    case object
    when Hash
      parameter_filter.filter(object).to_h do |key, inner|
        [ key, DROPPED_KEYS.include?(key.to_s.downcase) ? FILTERED : value(inner, depth + 1) ]
      end
    when Array then object.map { |inner| value(inner, depth + 1) }
    when String then text(object)
    else object
    end
  end

  # The trace context holds only Sentry's own ids, which must stay valid hex.
  def contexts(hash)
    trace = hash[:trace] || hash["trace"]
    scrubbed = value(hash.except(:trace, "trace"))
    trace ? scrubbed.merge(trace: trace) : scrubbed
  end

  def scrub_request(request)
    request.data = nil if request.respond_to?(:data=)
    request.cookies = nil if request.respond_to?(:cookies=)
    request.env = nil if request.respond_to?(:env=)
    request.url = text(request.url) if request.url.is_a?(String)
    request.query_string = query(request.query_string) if request.query_string.is_a?(String)
    if request.headers.is_a?(Hash)
      request.headers = request.headers.select { |name, _| KEPT_HEADERS.any? { |kept| kept.casecmp?(name.to_s) } }
                                       .transform_values { |v| text(v) }
    end
  end

  def query(string)
    pairs = URI.decode_www_form(string)
    filtered = pairs.map do |key, val|
      [ key, parameter_filter.filter(key => val)[key] == val ? text(val) : FILTERED ]
    end
    text(URI.encode_www_form(filtered))
  rescue ArgumentError
    FILTERED
  end

  def scrub_breadcrumbs(event)
    return unless event.respond_to?(:breadcrumbs) && event.breadcrumbs.respond_to?(:each)

    event.breadcrumbs.each { |crumb| breadcrumb(crumb) }
  end

  def parameter_filter
    @parameter_filter ||= ActiveSupport::ParameterFilter.new(Rails.application.config.filter_parameters)
  end
end
