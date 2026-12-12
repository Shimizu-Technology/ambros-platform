require "rails_helper"
require "sentry/test_helper"

RSpec.describe ErrorTrackingScrubber do
  let(:qr_token) { RewardQrToken.generate }

  # The vectors the TypeScript scrubber's tests run too (packages/error-tracking/src/index.test.ts).
  VECTORS = JSON.parse(Rails.root.join("../packages/error-tracking/scrub-vectors.json").read)

  describe ".text on the shared vectors" do
    VECTORS.fetch("scrubbed").each do |vector|
      it "scrubs #{vector['note']}: #{vector['in'].truncate(60)}" do
        expect(described_class.text(vector["in"])).to eq(vector["out"])
      end
    end

    VECTORS.fetch("linear").each do |vector|
      it "stays fast on long input: #{vector['note']}" do
        text = (vector["repeat"] * vector["times"]) + vector["suffix"]
        started = Process.clock_gettime(Process::CLOCK_MONOTONIC)
        expect(described_class.text(text)).to eq(text)
        elapsed_ms = (Process.clock_gettime(Process::CLOCK_MONOTONIC) - started) * 1000
        expect(elapsed_ms).to be < vector["max_ms"]
      end
    end

    VECTORS.fetch("unchanged").each do |text|
      it "leaves readable text alone: #{text.truncate(60)}" do
        expect(described_class.text(text)).to eq(text)
      end
    end
  end

  describe ".text" do
    it "removes printed-QR codes from the /s/ path and #code= fragments" do
      expect(described_class.text("GET https://api.example.test/s/#{qr_token} failed"))
        .to eq("GET https://api.example.test/s/[Filtered] failed")
      expect(described_class.text("https://current.example.test/scan#code=ABCD&x=1"))
        .to eq("https://current.example.test/scan#code=[Filtered]&x=1")
      expect(described_class.text("/scan?code=ABCD")).to eq("/scan?code=[Filtered]")
    end

    it "removes secret-looking query values, S3 signatures included" do
      url = "https://b.s3.example.test/f.pdf?X-Amz-Credential=AKIA%2F1&X-Amz-Signature=abc123&page=2&refresh_token=r1"
      expect(described_class.text(url)).to eq(
        "https://b.s3.example.test/f.pdf?X-Amz-Credential=[Filtered]&X-Amz-Signature=[Filtered]&page=2&refresh_token=[Filtered]"
      )
    end

    it "removes emails, phone numbers, member codes, pickup codes, QR tokens and bearer tokens" do
      message = "member owner@example.test (+1 671-000-0142, 671.000.0199, 6710000123) " \
                "CGR-AB12CD34EF CGRAB12CD34EF pickup CG-7KQ2MX " \
                "qr #{qr_token} #{RewardQrToken.display(qr_token)} Authorization: Bearer abc.def-ghi " \
                "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_part"
      scrubbed = described_class.text(message)

      [ "owner@example.test", "671-000-0142", "000-0199", "6710000123", "CGR-AB12CD34EF", "CGRAB12CD34EF",
        "CG-7KQ2MX", qr_token, RewardQrToken.display(qr_token), "abc.def-ghi", "eyJhbGci" ].each do |secret|
        expect(scrubbed).not_to include(secret)
      end
      expect(scrubbed).to include("[email]", "[phone]", "[member code]", "[pickup code]", "[token]", "Bearer [Filtered]", "[jwt]")
    end

    it "keeps ordinary words, class names, table names, versions, dates and small ids readable" do
      message = "ActiveRecord::RecordNotFound in solid_queue_recurring_executions (id 4521) on 2026-12-12 12:30, Ruby 3.3.14"
      expect(described_class.text(message)).to eq(message)
    end

    it "leaves non-strings alone" do
      expect(described_class.text(nil)).to be_nil
      expect(described_class.text(42)).to eq(42)
    end
  end

  describe ".value" do
    it "filters filter_parameters keys and job arguments at any depth, and scrubs every string" do
      data = {
        "phone" => "+16710000100",
        "nested" => { "member_code" => "CGR-AB12CD34EF", "note" => "call owner@example.test", "count" => 3 },
        "arguments" => [ 123, "seal" ],
        "Body" => "raw",
        "list" => [ "/s/#{qr_token}", { "email" => "a@example.test" } ]
      }
      expect(described_class.value(data)).to eq(
        "phone" => "[FILTERED]",
        "nested" => { "member_code" => "[FILTERED]", "note" => "call [email]", "count" => 3 },
        "arguments" => "[Filtered]",
        "Body" => "[Filtered]",
        "list" => [ "/s/[Filtered]", { "email" => "[FILTERED]" } ]
      )
    end
  end

  # The initializer's real settings on a captured event: nothing personal reaches the transport.
  describe "an event captured with the initializer's settings" do
    include Sentry::TestHelper

    around do |example|
      previous = ENV.to_h.slice("SENTRY_DSN", "SENTRY_ENVIRONMENT")
      ENV["SENTRY_DSN"] = Sentry::TestHelper::DUMMY_DSN
      ENV["SENTRY_ENVIRONMENT"] = "test"
      load Rails.root.join("config/initializers/sentry.rb")
      setup_sentry_test
      example.run
    ensure
      teardown_sentry_test
      Sentry.close if Sentry.initialized?
      ENV.delete("SENTRY_DSN")
      ENV.delete("SENTRY_ENVIRONMENT")
      ENV.update(previous)
    end

    it "keeps personal sending off and drops bodies, cookies, the user and secrets" do
      expect(Sentry.configuration.send_default_pii).to be(false)

      env = Rack::MockRequest.env_for(
        "https://api.example.test/api/v1/rewards/claims?email=owner%40example.test&page=2#code=#{qr_token}",
        method: "POST",
        input: { code: qr_token, phone: "+16710000100" }.to_json,
        "CONTENT_TYPE" => "application/json",
        "HTTP_AUTHORIZATION" => "Bearer secret-access-token",
        "HTTP_COOKIE" => "session=abc",
        "HTTP_REFERER" => "https://current.example.test/scan#code=#{qr_token}",
        "HTTP_USER_AGENT" => "RSpec"
      )
      Sentry.with_scope do |scope|
        scope.set_rack_env(env)
        scope.set_user(id: 7, email: "owner@example.test", ip_address: "203.0.113.9")
        scope.set_extras(member_code: "CGR-AB12CD34EF", note: "texted 671-000-0142")
        scope.set_tags(path: "/s/#{qr_token}")
        scope.set_context("active_job", { "job_class" => "StaffAlertJob", "arguments" => [ 5 ] })
        Sentry.add_breadcrumb(Sentry::Breadcrumb.new(category: "http", message: "GET /s/#{qr_token}",
                                                     data: { "url" => "https://x.test/?token=t0k3n" }))
        Sentry.capture_exception(RuntimeError.new("no account for owner@example.test / CG-7KQ2MX"))
      end

      event = last_sentry_event
      expect(event).to be_present
      json = event.to_h.to_json
      [ "owner@example.test", "owner%40example.test", qr_token, "+16710000100", "secret-access-token", "session=abc",
        "CGR-AB12CD34EF", "671-000-0142", "CG-7KQ2MX", "t0k3n", "203.0.113.9" ].each do |secret|
        expect(json).not_to include(secret), "#{secret} reached the event: #{json}"
      end
      expect(event.request.data).to be_nil
      expect(event.request.cookies).to be_blank
      expect(event.request.headers.keys).to include("User-Agent")
      expect(event.request.headers.keys).to all(be_in(described_class::KEPT_HEADERS))
      expect(event.exception.values.last.value).to include("[email]", "[pickup code]")
      expect(event.contexts.dig("active_job", "arguments")).to eq("[Filtered]")
      expect(event.contexts.dig(:trace, :trace_id)).to match(/\A\h{32}\z/)
    end
  end
end
