require "rails_helper"

# The new inquiry alert's words and link, and the shared sandbox rules (slice N1a). Routing and
# sending are in spec/services/staff_alert_email_spec.rb.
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
      contact_phone: "+1 (671) 000-0301",
      organization_name: "Synthetic Island League",
      message: "Requesting sponsorship information for our regional league.",
      details_json: { "sponsorship_scope" => "individual_team" }
    )
  end

  describe ".content" do
    it "says what it's about in plain words, links straight to the inquiry, and carries no customer details" do
      content = described_class.content(inquiry, env: { "ADMIN_APP_URL" => "https://admin.example.test/" })
      text = content[:lines].join("\n")

      expect(content[:subject]).to eq("New website inquiry for Events & Sponsorships, Guam Headquarters (#{inquiry.public_reference})")
      expect(text).to include("What it's about: Sponsorship / Community Event", "Team: Events & Sponsorships",
                              "Island: Guam Headquarters", "Reference: #{inquiry.public_reference}",
                              "Sponsorship for: one sports team (not a league or big event)")
      expect(text).to include("https://admin.example.test/?section=inquiries&inquiry=#{inquiry.id}")
      expect(text).not_to match(/Door:|Routed Team:|Oceania Branch:|encrypted/i)

      combined = "#{content[:subject]}\n#{text}"
      [ "Synthetic Coordinator", "coordinator@example.test", "000-0301", "Synthetic Island League", "regional league" ]
        .each { |pii| expect(combined).not_to include(pii) }
    end

    it "says whether the guests are 21 or older on a bulk or event order" do
      bulk = Inquiry.create!(kind: "bulk_event", branch: guam, contact_name: "Synthetic Planner",
                             contact_email: "planner@example.test", message: "Synthetic", attested_21_plus: true,
                             details_json: { "event_date" => "2027-02-14", "estimated_headcount" => 100 })
      expect(described_class.content(bulk)[:lines]).to include("They confirmed the guests are 21 or older: Yes")
    end
  end

  describe ".resolve_sandbox_email" do
    it "defaults to the sandbox inbox and honors PREVIEW_SANDBOX_EMAIL on the sandbox domain" do
      expect(described_class.resolve_sandbox_email(env: {})).to eq("admin@shimizu-technology.com")
      expect(described_class.resolve_sandbox_email(env: { "PREVIEW_SANDBOX_EMAIL" => "support@shimizu-technology.com" }))
        .to eq("support@shimizu-technology.com")
    end

    it "refuses personal domains and any domain other than the sandbox one" do
      expect { described_class.resolve_sandbox_email(env: { "PREVIEW_SANDBOX_EMAIL" => "alerts@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}" }) }
        .to raise_error(InquiryNotificationService::ConfigurationError, %r{personal/consumer email domain})
      [
        { "PREVIEW_SANDBOX_EMAIL" => "someone@outside-corp.com" },
        { "EMAIL_SANDBOX_TO" => "someone@outside-corp.com" },
        { "PREVIEW_SANDBOX_EMAIL" => "ops@evil-shimizu-technology.com" }
      ].each do |env|
        expect { described_class.resolve_sandbox_email(env: env) }
          .to raise_error(InquiryNotificationService::ConfigurationError, /@shimizu-technology\.com/)
      end
    end
  end

  describe ".preview_sandbox_mode?" do
    it "is off only on live production" do
      expect(described_class.preview_sandbox_mode?(env: { "PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live" })).to be(false)
      expect(described_class.preview_sandbox_mode?(env: { "PLATFORM_MODE" => "preview" })).to be(true)
      expect(described_class.preview_sandbox_mode?(env: { "PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "sandbox" })).to be(true)
    end
  end
end

RSpec.describe TurnstileVerifier do
  describe "the shared widget" do
    let(:env) do
      { "TURNSTILE_SECRET_KEY" => "synthetic",
        "AMBROS_SITE_URL" => "https://public.example.test/",
        "CURRENT_GUAM_APP_URL" => "https://current.example.test" }
    end

    def verified?(form, hostname:, action:)
      allow(described_class).to receive(:post_siteverify).and_return(
        JSON.generate(success: true, hostname: hostname, action: action)
      )
      described_class.verify(token: "synthetic", action: form, env: env).success?
    end

    { "public.example.test" => %w[inquiry job_application], "current.example.test" => %w[signup signin] }.each do |host, forms|
      forms.permutation.each do |form, other_form|
        it "requires #{host} and the #{form} action" do
          other_host = host == "public.example.test" ? "current.example.test" : "public.example.test"
          expect(verified?(form, hostname: host, action: form)).to be(true)
          expect(verified?(form, hostname: other_host, action: form)).to be(false)
          expect(verified?(form, hostname: host, action: other_form)).to be(false)
          expect(verified?(form, hostname: nil, action: form)).to be(false)
          expect(verified?(form, hostname: host, action: nil)).to be(false)
        end
      end
    end

    describe "the missing-action rollout window" do
      around { |example| travel_to(Time.utc(2026, 12, 22, 0, 0, 0)) { example.run } }

      it "accepts a token without an action only before the configured time, outside production" do
        env["PLATFORM_MODE"] = "preview"
        env["TURNSTILE_ALLOW_MISSING_ACTION_UNTIL"] = "2026-12-22T06:00:00Z"
        expect(verified?("inquiry", hostname: "public.example.test", action: nil)).to be(true)
        expect(verified?("inquiry", hostname: "public.example.test", action: "")).to be(true)
        expect(verified?("inquiry", hostname: "public.example.test", action: "signup")).to be(false)
        expect(verified?("inquiry", hostname: "current.example.test", action: nil)).to be(false)

        env["TURNSTILE_ALLOW_MISSING_ACTION_UNTIL"] = "2026-12-21T23:59:59Z"
        expect(verified?("inquiry", hostname: "public.example.test", action: nil)).to be(false)
      end

      it "works on preview, which runs RAILS_ENV=production, but not in production" do
        allow(Rails.env).to receive(:production?).and_return(true)
        allow(Rails).to receive(:env).and_return(ActiveSupport::EnvironmentInquirer.new("production"))
        env["TURNSTILE_ALLOW_MISSING_ACTION_UNTIL"] = "2026-12-22T06:00:00Z"

        env["PLATFORM_MODE"] = "preview"
        expect(verified?("signup", hostname: "current.example.test", action: nil)).to be(true)
        env["PLATFORM_MODE"] = "production"
        expect(verified?("signup", hostname: "current.example.test", action: nil)).to be(false)
        env.delete("PLATFORM_MODE")
        expect(verified?("signup", hostname: "current.example.test", action: nil)).to be(false)
        env["PLATFORM_MODE"] = "prod"
        expect(verified?("signup", hostname: "current.example.test", action: nil)).to be(false)
      end

      it "is strict when unset, malformed, or in production" do
        env["PLATFORM_MODE"] = "preview"
        expect(verified?("signin", hostname: "current.example.test", action: nil)).to be(false)
        env["TURNSTILE_ALLOW_MISSING_ACTION_UNTIL"] = "tomorrow"
        expect(verified?("signin", hostname: "current.example.test", action: nil)).to be(false)
        env["TURNSTILE_ALLOW_MISSING_ACTION_UNTIL"] = "2026-12-22T06:00:00Z"
        env["PLATFORM_MODE"] = "production"
        expect(verified?("signin", hostname: "current.example.test", action: nil)).to be(false)
      end
    end

    it "passes the form's action to a test verifier that asks for it" do
      seen = []
      described_class.custom_verifier = lambda do |token:, remote_ip:, action:|
        seen << action
        TurnstileVerifier::Result.new(success: true)
      end
      described_class.verify(token: "synthetic", action: "signin", env: env)
      described_class.custom_verifier = ->(token:, remote_ip:) { TurnstileVerifier::Result.new(success: true) }
      expect(described_class.verify(token: "synthetic", action: "signin", env: env).success?).to be(true)
      expect(seen).to eq([ "signin" ])
    ensure
      described_class.custom_verifier = nil
    end

    it "fails closed without a configured site" do
      env.delete("AMBROS_SITE_URL")
      expect(verified?("inquiry", hostname: "public.example.test", action: "inquiry")).to be(false)
    end
  end

  it "fails closed in production when TURNSTILE_SECRET_KEY is missing" do
    result = described_class.verify(
      action: "inquiry",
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
      action: "inquiry",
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
        action: "inquiry",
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
      action: "inquiry",
      token: "",
      remote_ip: "203.0.113.10",
      env: { "PLATFORM_MODE" => "preview", "TURNSTILE_SECRET_KEY" => "synthetic-turnstile-secret" }
    )

    expect(result.success).to be(false)
    expect(result.code).to eq("turnstile_token_missing")
  end
end
