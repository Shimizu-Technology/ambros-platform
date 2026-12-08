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
