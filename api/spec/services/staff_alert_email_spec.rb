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

      expect(result).to have_attributes(status: "delivered", sandboxed: true)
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
      expect(described_class.deliver("new_inquiry", inquiry, env: LIVE.merge("RESEND_API_KEY" => "re_synthetic"))).to be_delivered
      expect(ResendEmailClient).to have_received(:post).with(hash_including(api_key: "re_synthetic"))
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
