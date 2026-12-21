require "rails_helper"

# ClickSend is never called for real: Net::HTTP is replaced with a double that records the request.
RSpec.describe ClicksendClient do
  let(:env) { { "CLICKSEND_USERNAME" => "spec-user", "CLICKSEND_API_KEY" => "spec-key", "CLICKSEND_SENDER_ID" => "+1671555#{"0199"}" } }
  let(:phone) { "+1671555#{"0142"}" }
  let(:http) { instance_double(Net::HTTP) }
  let(:sent) { [] }

  def response(klass, code, body)
    instance_double(klass, code: code, body: body).tap do |double|
      allow(double).to receive(:is_a?) { |k| klass <= k }
    end
  end

  def stub_http(result = nil, &block)
    allow(Net::HTTP).to receive(:new).with("rest.clicksend.com", 443).and_return(http)
    allow(http).to receive_messages(:use_ssl= => true, :open_timeout= => 3, :read_timeout= => 8, :write_timeout= => 5,
                                    :max_retries= => 0)
    allow(http).to receive(:request) do |request|
      sent << request
      block ? block.call : result
    end
  end

  def success_body(status: "SUCCESS", message_id: "B1C2D3E4-0000-4000-8000-ABCDEF012345")
    { http_code: 200, response_code: "SUCCESS",
      data: { messages: [ { status: status, message_id: message_id, to: phone } ] } }.to_json
  end

  it "posts one message with basic auth, the sender, the reference and short timeouts, never retrying" do
    stub_http(response(Net::HTTPOK, "200", success_body))

    result = described_class.new(env: env).send_sms(to: phone, body: "Your code is 123456.", reference: "otp:42")

    expect(result).to have_attributes(delivered: true, status: "sent", message_id: "B1C2D3E4-0000-4000-8000-ABCDEF012345")
    expect(sent.size).to eq(1)
    request = sent.first
    expect(request.path).to eq("/v3/sms/send")
    expect(request["Authorization"]).to eq("Basic #{Base64.strict_encode64('spec-user:spec-key')}")
    message = JSON.parse(request.body).fetch("messages").sole
    expect(message).to include("to" => phone, "body" => "Your code is 123456.", "custom_string" => "otp:42",
                               "from" => "+1671555#{"0199"}", "source" => "ambros-platform")
    expect(http).to have_received(:open_timeout=).with(3)
    expect(http).to have_received(:read_timeout=).with(8)
    expect(http).to have_received(:write_timeout=).with(5)
    expect(http).to have_received(:max_retries=).with(0)
  end

  it "leaves out `from` when no sender is set (ClickSend uses the account's number)" do
    stub_http(response(Net::HTTPOK, "200", success_body))

    described_class.new(env: env.except("CLICKSEND_SENDER_ID")).send_sms(to: phone, body: "x", reference: "otp:1")

    expect(JSON.parse(sent.first.body)["messages"].sole).not_to have_key("from")
  end

  it "sends nothing without credentials" do
    allow(Net::HTTP).to receive(:new)

    result = described_class.new(env: {}).send_sms(to: phone, body: "x", reference: "otp:1")

    expect(result).to have_attributes(delivered: false, status: "missing_credentials")
    expect(Net::HTTP).not_to have_received(:new)
  end

  it "reports a refused message by its status word, never echoing the response" do
    stub_http(response(Net::HTTPOK, "200", success_body(status: "INVALID_RECIPIENT", message_id: nil)))

    result = described_class.new(env: env).send_sms(to: phone, body: "x", reference: "otp:1")

    expect(result).to have_attributes(delivered: false, status: "invalid_recipient", message_id: nil)
  end

  it "reports HTTP errors by code and scrubs unexpected words" do
    stub_http(response(Net::HTTPUnauthorized, "401", { response_code: "UNAUTHORIZED", response_msg: "bad #{phone}" }.to_json))
    expect(described_class.new(env: env).send_sms(to: phone, body: "x", reference: "otp:1").status).to eq("http_401")

    stub_http(response(Net::HTTPOK, "200", { response_code: "odd #{phone}" }.to_json))
    result = described_class.new(env: env).send_sms(to: phone, body: "x", reference: "otp:1")
    expect(result.status).to eq("provider_error")
    expect(result.status).not_to include(phone)
  end

  it "treats a timeout as a failed send and makes exactly one attempt" do
    stub_http { raise Net::ReadTimeout }

    result = described_class.new(env: env).send_sms(to: phone, body: "x", reference: "otp:1")

    expect(result).to have_attributes(delivered: false, status: "timeout")
    expect(sent.size).to eq(1)
  end
end
