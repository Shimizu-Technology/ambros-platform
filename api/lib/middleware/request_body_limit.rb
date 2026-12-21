require "active_support/core_ext/numeric/bytes"
require "stringio"

# Bound the raw input before Rack or Rails parses parameters. The API receives
# CSV imports and upload metadata. Presigned file uploads go straight to storage.
class RequestBodyLimit
  MAX_BYTES = 2.megabytes

  def initialize(app)
    @app = app
  end

  def call(rack_env)
    return too_large if rack_env["CONTENT_LENGTH"].to_i > MAX_BYTES

    # Chunked bodies may have no declared length. Read at most one byte past
    # the limit and replay the original bytes, including signed webhook bodies.
    if (input = rack_env["rack.input"])
      body = String.new(encoding: Encoding::BINARY)
      while (chunk = input.read([ 16.kilobytes, MAX_BYTES + 1 - body.bytesize ].min))
        break if chunk.empty?

        body << chunk
        return too_large if body.bytesize > MAX_BYTES
      end
      rack_env["rack.input"] = StringIO.new(body)
    end

    @app.call(rack_env)
  end

  private

  def too_large
    body = { error: "payload_too_large", code: "payload_too_large", message: "Request body exceeds 2 MiB." }
    [ 413, { "content-type" => "application/json" }, [ body.to_json ] ]
  end
end
