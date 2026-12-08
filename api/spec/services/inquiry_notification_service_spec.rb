require "rails_helper"

RSpec.describe InquiryNotificationService do
  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
      b.contact_email = "desk@ambros-synthetic.example"
    end
  end

  let(:inquiry) do
    Inquiry.create!(
      kind: "sponsorship",
      branch: guam,
      contact_name: "Synthetic Coordinator",
      contact_email: "coordinator@example.test",
      organization_name: "Synthetic Island League",
      message: "Requesting sponsorship information for our regional league.",
      details_json: { "sponsorship_scope" => "individual_team" }
    )
  end

  it "reroutes all preview emails strictly to admin@shimizu-technology.com with [PREVIEW SANDBOX] prefix" do
    captured = []
    described_class.custom_sender = lambda do |envelope|
      captured << envelope
      { delivered: true, id: "re_preview_123" }
    end

    guam.update!(contact_email: "live-guam-desk@ambros-synthetic.example")

    result = described_class.deliver(
      inquiry,
      env: {
        "PLATFORM_MODE" => "preview",
        "EMAIL_DELIVERY_MODE" => "sandbox"
      }
    )

    expect(result.delivered).to be(true)
    expect(result.sandbox_rerouted).to be(true)
    expect(result.to).to eq([ "admin@shimizu-technology.com" ])
    expect(result.from).to eq("noreply@shimizu-technology.com")
    expect(result.subject).to start_with("[PREVIEW SANDBOX] ")
    expect(captured.size).to eq(1)
    expect(captured.first[:to]).to eq([ "admin@shimizu-technology.com" ])
    expect(captured.first[:to]).not_to include("live-guam-desk@ambros-synthetic.example")
    expect(captured.first[:text]).to include(inquiry.public_reference)
    expect(captured.first[:text]).to include("Individual Team Request")
    expect(captured.first[:text]).not_to include("coordinator@example.test")
  end

  it "honors PREVIEW_SANDBOX_EMAIL when configured on a non-personal domain" do
    captured = []
    described_class.custom_sender = ->(envelope) { captured << envelope; { delivered: true } }

    result = described_class.deliver(
      inquiry,
      env: {
        "PLATFORM_MODE" => "preview",
        "PREVIEW_SANDBOX_EMAIL" => "support@shimizu-technology.com"
      }
    )

    expect(result.to).to eq([ "support@shimizu-technology.com" ])
    expect(result.sandbox_rerouted).to be(true)
  end

  it "refuses sending to any personal/consumer email domain in preview or production" do
    blocked_personal_address = "alerts@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}"

    expect do
      described_class.deliver(
        inquiry,
        env: {
          "PLATFORM_MODE" => "preview",
          "PREVIEW_SANDBOX_EMAIL" => blocked_personal_address
        }
      )
    end.to raise_error(InquiryNotificationService::ConfigurationError, /personal\/consumer email domain/)
  end

  it "rejects ANY non-@shimizu-technology.com domain in preview mode (including external business domains)" do
    [
      { "PLATFORM_MODE" => "preview", "PREVIEW_SANDBOX_EMAIL" => "someone@outside-corp.com" },
      { "PLATFORM_MODE" => "preview", "EMAIL_SANDBOX_TO" => "someone@outside-corp.com" },
      { "PLATFORM_MODE" => "preview", "PREVIEW_SANDBOX_EMAIL" => "ops@evil-shimizu-technology.com" }
    ].each do |env_vars|
      expect do
        described_class.deliver(inquiry, env: env_vars)
      end.to raise_error(InquiryNotificationService::ConfigurationError, /@shimizu-technology\.com/)
    end
  end

  it "rescues transient network errors from Resend HTTP calls cleanly" do
    http_double = instance_double(Net::HTTP)
    allow(Net::HTTP).to receive(:new).and_return(http_double)
    allow(http_double).to receive(:use_ssl=)
    allow(http_double).to receive(:open_timeout=)
    allow(http_double).to receive(:read_timeout=)
    allow(http_double).to receive(:request).and_raise(Errno::EHOSTUNREACH, "network down")

    result = described_class.deliver(
      inquiry,
      env: {
        "PLATFORM_MODE" => "preview",
        "RESEND_API_KEY" => "re_synthetic_test_key"
      }
    )

    expect(result.delivered).to be(false)
    expect(result.status).to eq("network_error")
  end

  it "routes to live branch/team recipient without sandbox prefix in production live mode" do
    captured = []
    described_class.custom_sender = ->(envelope) { captured << envelope; { delivered: true, id: "re_prod_1" } }
    guam.update!(contact_email: "island-desk@ambros-synthetic.example")

    result = described_class.deliver(
      inquiry,
      env: {
        "PLATFORM_MODE" => "production",
        "EMAIL_DELIVERY_MODE" => "live",
        "INQUIRY_ALERT_EMAIL_MARKETING_COMMUNITY" => "community-desk@ambros-synthetic.example"
      }
    )

    expect(result.delivered).to be(true)
    expect(result.sandbox_rerouted).to be(false)
    expect(result.to).to eq([ "community-desk@ambros-synthetic.example" ])
    expect(result.subject).not_to include("[PREVIEW SANDBOX]")
  end
end

RSpec.describe TurnstileVerifier do
  it "fails closed in production when TURNSTILE_SECRET_KEY is missing" do
    result = described_class.verify(
      token: "any-token",
      remote_ip: "203.0.113.10",
      env: { "PLATFORM_MODE" => "production" }
    )

    expect(result.success).to be(false)
    expect(result.code).to eq("turnstile_unconfigured")
  end

  it "fails closed whenever Rails.env.production? is true and TURNSTILE_SECRET_KEY is blank" do
    allow(Rails.env).to receive(:production?).and_return(true)

    result = described_class.verify(
      token: "any-token",
      remote_ip: "203.0.113.10",
      env: { "PLATFORM_MODE" => "preview" }
    )

    expect(result.success).to be(false)
    expect(result.code).to eq("turnstile_unconfigured")
  end

  it "rescues Errno::EHOSTUNREACH / Errno::ENETUNREACH / IOError when contacting Turnstile" do
    [ Errno::EHOSTUNREACH, Errno::ENETUNREACH, IOError ].each do |error_class|
      http_double = instance_double(Net::HTTP)
      allow(Net::HTTP).to receive(:new).and_return(http_double)
      allow(http_double).to receive(:use_ssl=)
      allow(http_double).to receive(:open_timeout=)
      allow(http_double).to receive(:read_timeout=)
      allow(http_double).to receive(:request).and_raise(error_class, "unreachable")

      result = described_class.verify(
        token: "synthetic-token",
        remote_ip: "203.0.113.10",
        env: { "PLATFORM_MODE" => "preview", "TURNSTILE_SECRET_KEY" => "synthetic-secret" }
      )

      expect(result.success).to be(false)
      expect(result.code).to eq("turnstile_verification_failed")
    end
  end

  it "rejects missing tokens when TURNSTILE_SECRET_KEY is configured" do
    result = described_class.verify(
      token: "",
      remote_ip: "203.0.113.10",
      env: { "PLATFORM_MODE" => "preview", "TURNSTILE_SECRET_KEY" => "synthetic-turnstile-secret" }
    )

    expect(result.success).to be(false)
    expect(result.code).to eq("turnstile_token_missing")
  end
end
