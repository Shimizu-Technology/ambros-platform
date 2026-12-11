require "rails_helper"

# Slice N1a routing rules for the staff alert emails: the most specific recipients win, the island's
# contact email is a fallback, personal addresses are never used (and say so), there is no Shimizu
# fallback in production, and the test site reroutes everything to the sandbox inbox.
RSpec.describe StaffAlertEmail do
  LIVE = { "PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live" }.freeze
  PREVIEW = { "PLATFORM_MODE" => "preview", "EMAIL_DELIVERY_MODE" => "sandbox" }.freeze

  let!(:guam) { Branch.create!(slug: "sae-guam", name: "SAE Guam", territory_code: "GU", timezone: "Pacific/Guam", contact_email: nil) }
  let!(:saipan) { Branch.create!(slug: "sae-saipan", name: "SAE Saipan", territory_code: "MP", timezone: "Pacific/Guam", contact_email: nil) }
  let(:sent) { [] }

  before { described_class.custom_sender = ->(envelope) { sent << envelope; { status: "delivered", id: "re_1" } } }

  def inquiry!(branch, kind: "new_account")
    Inquiry.create!(kind: kind, branch: branch, contact_name: "Synthetic Buyer", contact_email: "buyer@example.test",
                    message: "Synthetic message")
  end

  def application!(branch)
    job = JobPosting.create!(branch: branch, slug: "sae-job-#{SecureRandom.hex(3)}", title: "Synthetic Driver",
                             employment_type: "full_time", summary: "Synthetic", status: "open")
    JobApplication.create!(job_posting: job, branch: branch, applicant_full_name: "Synthetic Applicant",
                           applicant_email: "applicant@example.test", applicant_phone: "+1 (671) 000-0000",
                           answers_json: [], consent_attested: true, consent_attested_at: Time.current,
                           privacy_notice_version: "2026-12-v1", retain_until: 12.months.from_now)
  end

  def recipient!(kind, email, team: nil, branch: nil)
    NotificationRecipient.create!(alert_kind: kind, email: email, team: team, branch: branch)
  end

  def addresses(kind, record) = described_class.route_for(kind, record).addresses

  describe "new inquiry routing" do
    let(:inquiry) { inquiry!(guam) } # sales_accounts

    it "prefers team + island, then team on every island, then every team on the island, then the default" do
      recipient!("new_inquiry", "default@ambros.example.test")
      expect(addresses("new_inquiry", inquiry)).to eq([ "default@ambros.example.test" ])

      recipient!("new_inquiry", "guam-desk@ambros.example.test", branch: guam)
      expect(addresses("new_inquiry", inquiry)).to eq([ "guam-desk@ambros.example.test" ])

      recipient!("new_inquiry", "sales@ambros.example.test", team: "sales_accounts")
      expect(addresses("new_inquiry", inquiry)).to eq([ "sales@ambros.example.test" ])

      recipient!("new_inquiry", "guam-sales@ambros.example.test", team: "sales_accounts", branch: guam)
      recipient!("new_inquiry", "guam-sales-2@ambros.example.test", team: "sales_accounts", branch: guam)
      expect(addresses("new_inquiry", inquiry)).to contain_exactly("guam-sales@ambros.example.test", "guam-sales-2@ambros.example.test")

      # Other teams and islands don't match.
      expect(addresses("new_inquiry", inquiry!(saipan))).to eq([ "sales@ambros.example.test" ])
      expect(addresses("new_inquiry", inquiry!(saipan, kind: "general"))).to eq([ "default@ambros.example.test" ])
    end

    it "uses the island's contact email before the every-team, every-island default" do
      guam.update!(contact_email: "guam-contact@ambros.example.test")
      recipient!("new_inquiry", "default@ambros.example.test")
      expect(addresses("new_inquiry", inquiry)).to eq([ "guam-contact@ambros.example.test" ])
      expect(described_class.route_for("new_inquiry", inquiry).source).to eq(:island_contact)
    end

    it "skips a malformed island contact email: the next step wins, or nobody" do
      guam.update_column(:contact_email, "guam desk at ambros")
      expect(described_class.route_for("new_inquiry", inquiry)).to have_attributes(addresses: [], source: :nobody)
      expect(described_class.deliver("new_inquiry", inquiry, env: LIVE).error_code).to eq("no_recipient")

      recipient!("new_inquiry", "default@ambros.example.test")
      expect(described_class.route_for("new_inquiry", inquiry))
        .to have_attributes(addresses: [ "default@ambros.example.test" ], source: :every_team_every_island)
    end

    it "never sends to Shimizu in production: nobody set up is a failed, non-retried result" do
      result = described_class.deliver("new_inquiry", inquiry, env: LIVE)
      expect(result).to have_attributes(status: "failed", error_code: "no_recipient", transient: false)
      expect(sent).to be_empty
    end

    it "skips a personal island address and says so when nothing else is left" do
      guam.update_column(:contact_email, "guam-desk@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.first}")
      result = described_class.deliver("new_inquiry", inquiry, env: LIVE)
      expect(result.error_code).to eq("personal_address_only")
      expect(sent).to be_empty

      recipient!("new_inquiry", "default@ambros.example.test")
      expect(described_class.deliver("new_inquiry", inquiry, env: LIVE)).to be_delivered
      expect(sent.last[:to]).to eq([ "default@ambros.example.test" ])
    end

    it "sends live to the matched people with the plain subject and a deep link" do
      recipient!("new_inquiry", "sales@ambros.example.test", team: "sales_accounts")
      result = described_class.deliver("new_inquiry", inquiry, env: LIVE.merge("ADMIN_APP_URL" => "https://admin.example.test"))

      expect(result).to have_attributes(status: "delivered", recipient_count: 1, sandboxed: false, message_id: "re_1")
      expect(sent.last[:to]).to eq([ "sales@ambros.example.test" ])
      expect(sent.last[:subject]).to start_with("New website inquiry for Sales & New Accounts, SAE Guam")
      expect(sent.last[:text]).to include("https://admin.example.test/?section=inquiries&inquiry=#{inquiry.id}")
      expect(sent.last[:text]).not_to include("test site")
    end

    it "reroutes to the sandbox inbox on the test site, naming who it would have gone to" do
      recipient!("new_inquiry", "sales@ambros.example.test", team: "sales_accounts")
      result = described_class.deliver("new_inquiry", inquiry, env: PREVIEW)

      expect(result).to have_attributes(status: "delivered", sandboxed: true, recipient_count: 1)
      expect(sent.last[:to]).to eq([ "admin@shimizu-technology.com" ])
      expect(sent.last[:subject]).to start_with("[Test site] ")
      expect(sent.last[:text]).to include("On the live site this would go to: sales@ambros.example.test")
    end

    it "still sends to the sandbox on the test site when nobody is set up" do
      expect(described_class.deliver("new_inquiry", inquiry, env: PREVIEW)).to be_delivered
      expect(sent.last[:text]).to include("On the live site nobody is set up to get this email yet.")
    end
  end

  describe "new application routing" do
    let(:application) { application!(guam) }

    it "prefers the island, then every island, then the island's contact email" do
      guam.update!(contact_email: "guam-hr@ambros.example.test")
      expect(addresses("new_application", application)).to eq([ "guam-hr@ambros.example.test" ])

      recipient!("new_application", "hr@ambros.example.test")
      expect(addresses("new_application", application)).to eq([ "hr@ambros.example.test" ])

      recipient!("new_application", "guam-hr-lead@ambros.example.test", branch: guam)
      expect(addresses("new_application", application)).to eq([ "guam-hr-lead@ambros.example.test" ])
      # Inquiry recipients never get application alerts.
      recipient!("new_inquiry", "sales@ambros.example.test")
      expect(addresses("new_application", application!(saipan))).to eq([ "hr@ambros.example.test" ])
    end

    it "no longer drops a personal island address silently: the result names the reason" do
      guam.update_column(:contact_email, "hr@#{PlatformMode::PERSONAL_EMAIL_DOMAINS.last}")
      result = described_class.deliver("new_application", application, env: LIVE)
      expect(result).to have_attributes(status: "failed", error_code: "personal_address_only", transient: false)
      expect(sent).to be_empty
    end
  end

  describe "sending" do
    let(:inquiry) { inquiry!(guam) }

    before { recipient!("new_inquiry", "default@ambros.example.test") }

    {
      "network_error" => [ "provider_unavailable", true ],
      "rejected_http_429" => [ "provider_unavailable", true ],
      "rejected_http_503" => [ "provider_unavailable", true ],
      "rejected_http_422" => [ "provider_rejected", false ]
    }.each do |status, (code, transient)|
      it "classifies #{status} as #{code} (retry: #{transient})" do
        described_class.custom_sender = ->(_envelope) { { status: status } }
        result = described_class.deliver("new_inquiry", inquiry, env: LIVE)
        expect(result).to have_attributes(status: "failed", error_code: code, transient: transient, detail: status)
      end
    end

    it "treats a network exception from the email service as worth retrying" do
      described_class.custom_sender = ->(_envelope) { raise Errno::EHOSTUNREACH, "down" }
      expect(described_class.deliver("new_inquiry", inquiry, env: LIVE)).to have_attributes(error_code: "provider_unavailable", transient: true)
    end

    it "fails without retrying when email sending isn't set up (no RESEND_API_KEY)" do
      described_class.custom_sender = nil
      expect(described_class.deliver("new_inquiry", inquiry, env: LIVE))
        .to have_attributes(status: "failed", error_code: "email_not_set_up", transient: false)
    end

    it "posts through ResendEmailClient when a key is set" do
      described_class.custom_sender = nil
      allow(ResendEmailClient).to receive(:post).and_return(
        ResendEmailClient::Response.new(delivered: true, status: "delivered", message_id: "re_live", error_class: nil)
      )
      expect(described_class.deliver("new_inquiry", inquiry, env: LIVE.merge("RESEND_API_KEY" => "re_synthetic"),
                                                    idempotency_scope: "staff-alert-production-7")).to be_delivered
      expect(ResendEmailClient).to have_received(:post)
        .with(hash_including(api_key: "re_synthetic", idempotency_key: /\Astaff-alert-production-7-\h{12}\z/))
    end

    it "keeps the same Idempotency-Key for the same email, and a new one when what is sent changes" do
      keys = []
      described_class.custom_sender = ->(envelope) { keys << envelope[:idempotency_key]; { status: "rejected_http_503" } }
      2.times { described_class.deliver("new_inquiry", inquiry, env: LIVE, idempotency_scope: "staff-alert-production-7") }
      expect(keys.uniq.size).to eq(1)
      expect(keys.first).to match(/\Astaff-alert-production-7-\h{12}\z/)

      recipient!("new_inquiry", "second@ambros.example.test")
      described_class.deliver("new_inquiry", inquiry, env: LIVE, idempotency_scope: "staff-alert-production-7")
      expect(keys.last).not_to eq(keys.first)
      described_class.deliver("new_inquiry", inquiry, env: LIVE, idempotency_scope: "staff-alert-preview-7")
      expect(keys.last).to start_with("staff-alert-preview-7-")
    end

    it "lists the same recipients in the same order however the rows come back, so a retry keeps its key" do
      recipient!("new_inquiry", "zed@ambros.example.test")
      recipient!("new_inquiry", "amy@ambros.example.test")
      rows = NotificationRecipient.for_kind("new_inquiry").to_a
      forward = described_class.route("new_inquiry", branch: inquiry.branch, team: inquiry.assigned_team, rows: rows)
      backward = described_class.route("new_inquiry", branch: inquiry.branch, team: inquiry.assigned_team, rows: rows.reverse)
      expect(forward.addresses).to eq(backward.addresses)
      expect(forward.addresses).to eq(forward.addresses.sort)
    end

    it "reads only a text error name from Resend" do
      expect(ResendEmailClient.parse_error_name('{"name":"invalid_idempotent_request"}')).to eq("invalid_idempotent_request")
      expect(ResendEmailClient.parse_error_name('{"name":{"x":1}}')).to be_nil
      expect(ResendEmailClient.parse_error_name("[1,2]")).to be_nil
      expect(ResendEmailClient.parse_error_name("<html>oops</html>")).to be_nil
    end

    it "retries a 409 concurrent_idempotent_requests and stops on a 409 invalid_idempotent_request" do
      described_class.custom_sender = ->(_e) { { status: "rejected_http_409", error_name: "concurrent_idempotent_requests" } }
      expect(described_class.deliver("new_inquiry", inquiry, env: LIVE))
        .to have_attributes(status: "failed", error_code: "provider_unavailable", transient: true)

      described_class.custom_sender = ->(_e) { { status: "rejected_http_409", error_name: "invalid_idempotent_request" } }
      result = described_class.deliver("new_inquiry", inquiry, env: LIVE)
      expect(result).to have_attributes(status: "failed", error_code: "idempotency_conflict", transient: false,
                                        detail: "rejected_http_409 invalid_idempotent_request")
      expect(NotificationDelivery::PROBLEM_WORDS).to have_key("idempotency_conflict")
    end

    it "reads Resend's error name from a refused request" do
      http = instance_double(Net::HTTP)
      allow(Net::HTTP).to receive(:new).and_return(http)
      allow(http).to receive(:use_ssl=)
      allow(http).to receive(:open_timeout=)
      allow(http).to receive(:read_timeout=)
      conflict = Net::HTTPConflict.new("1.1", "409", "Conflict")
      allow(conflict).to receive(:body).and_return('{"statusCode":409,"name":"concurrent_idempotent_requests","message":"x"}')
      allow(http).to receive(:request).and_return(conflict)
      response = ResendEmailClient.post(envelope: { from: "a@example.test", to: [ "b@example.test" ], subject: "s", text: "t" },
                                        api_key: "re_synthetic", idempotency_key: "k")
      expect(response).to have_attributes(delivered: false, status: "rejected_http_409",
                                          error_name: "concurrent_idempotent_requests")
    end

    it "sends the idempotency key as Resend's Idempotency-Key header" do
      http = instance_double(Net::HTTP)
      allow(Net::HTTP).to receive(:new).and_return(http)
      allow(http).to receive(:use_ssl=)
      allow(http).to receive(:open_timeout=)
      allow(http).to receive(:read_timeout=)
      captured = nil
      allow(http).to receive(:request) do |request|
        captured = request
        Net::HTTPOK.new("1.1", "200", "OK").tap { |r| allow(r).to receive(:body).and_return('{"id":"re_x"}') }
      end
      ResendEmailClient.post(envelope: { from: "a@example.test", to: [ "b@example.test" ], subject: "s", text: "t" },
                             api_key: "re_synthetic", idempotency_key: "staff-alert-9")
      expect(captured["Idempotency-Key"]).to eq("staff-alert-9")
      expect(JSON.parse(captured.body)).not_to have_key("idempotency_key")
    end
  end

  describe "Branch#contact_email" do
    it "must look like an email address when set; blank is fine" do
      expect(guam.update(contact_email: "not an email")).to be(false)
      expect(guam.errors[:contact_email]).to include("doesn't look like an email address")
      expect(guam.update(contact_email: "")).to be(true)
      expect(guam.update(contact_email: "desk@ambros.example.test")).to be(true)
    end

    it "lets an older row with a bad address be edited without fixing it first" do
      guam.update_column(:contact_email, "legacy value")
      expect(guam.reload.update(name: "SAE Guam renamed")).to be(true)
    end
  end

  describe ".send_test" do
    it "sends one short email to that row's address, describing what it gets" do
      row = recipient!("new_inquiry", "sales@ambros.example.test", team: "sales_accounts", branch: guam)
      expect(described_class.send_test(row, env: LIVE)).to be_delivered
      expect(sent.last[:to]).to eq([ "sales@ambros.example.test" ])
      expect(sent.last[:subject]).to eq("Test email from Ambros Staff Admin")
      expect(sent.last[:text]).to include("a customer sends a website inquiry for Sales & New Accounts on SAE Guam")
    end

    it "goes to the sandbox inbox on the test site" do
      row = recipient!("new_application", "hr@ambros.example.test")
      expect(described_class.send_test(row, env: PREVIEW)).to have_attributes(status: "delivered", sandboxed: true)
      expect(sent.last[:to]).to eq([ "admin@shimizu-technology.com" ])
    end
  end
end
