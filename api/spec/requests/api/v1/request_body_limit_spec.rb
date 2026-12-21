require "rails_helper"

RSpec.describe RequestBodyLimit, type: :request do
  it "refuses oversized invalid JSON before parsing it" do
    post "/api/v1/public/inquiries", params: "x" * (2.megabytes + 1), headers: { "CONTENT_TYPE" => "application/json" }
    expect(response.status).to eq(413)
    expect(response.parsed_body).to eq(
      "error" => "payload_too_large", "code" => "payload_too_large", "message" => "Request body exceeds 2 MiB."
    )
  end

  it "rejects an oversized declared length without reading the stream" do
    input = StringIO.new("small")
    status, = described_class.new(nil).call("rack.input" => input, "CONTENT_LENGTH" => (2.megabytes + 1).to_s)
    expect(status).to eq(413)
    expect(input.pos).to eq(0)
  end

  it "bounds reads even without a length or with an understated length" do
    [ nil, "1" ].each do |length|
      input = StringIO.new("x" * 3.megabytes)
      status, = described_class.new(nil).call("rack.input" => input, "CONTENT_LENGTH" => length)
      expect(status).to eq(413)
      expect(input.pos).to eq(2.megabytes + 1)
    end
  end

  it "passes the exact limit through byte for byte" do
    body = "x" * 2.megabytes
    app = ->(env) { env.fetch("rack.input").read }
    expect(described_class.new(app).call("rack.input" => StringIO.new(body))).to eq(body)
  end
end
