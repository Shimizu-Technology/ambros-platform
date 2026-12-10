require "rails_helper"

RSpec.describe StaffInviteEmail do
  let(:inviter) { staff_with_roles!("owner") }
  let(:invitee) { staff_with_roles!("ambros-site-editor", bound: false) }
  let(:url) { "https://accounts.example.test/sign-up?__clerk_ticket=synthetic-ticket" }
  let(:expires_at) { 30.days.from_now }
  let(:live_env) { { "PLATFORM_MODE" => "production", "EMAIL_DELIVERY_MODE" => "live" } }

  before do
    inviter.update!(full_name: "Owner Example")
    invitee.update!(full_name: "Invitee Example")
  end

  def envelope(env: live_env, staff_user: invitee, by: inviter, at: expires_at)
    described_class.build_envelope(staff_user: staff_user, inviter: by, url: url, expires_at: at, env: env)
  end

  it "builds HTML and text that both carry the link, inviter, role summary and expiry" do
    mail = envelope
    expiry = "This link works for 30 days, until #{expires_at.in_time_zone('Pacific/Guam').strftime('%B %-d, %Y')}."

    expect(mail[:subject]).to eq("You're invited to the Ambros staff site")
    expect(mail[:from]).to eq("Ambros Staff <noreply@shimizu-technology.com>")
    expect(mail[:to]).to eq([ invitee.email ])

    wanted = [ url, "Owner Example invited you to the Ambros staff site.", "You'll be able to manage the Ambros site and the media library.", expiry, "Ambros Inc. · Harmon, Guam" ]
    wanted.each do |fragment|
      expect(mail[:text]).to include(fragment)
      expect(mail[:html]).to include(ERB::Util.html_escape(fragment))
    end
    # No consumer mailbox (the vendor login address included) ever appears in the email.
    PlatformMode::PERSONAL_EMAIL_DOMAINS.each { |domain| expect(mail.values.join).not_to include("@#{domain}") }
    expect(mail[:text]).to start_with("Hi Invitee,")
    expect(mail[:html]).to include("Hi Invitee,", "Accept invitation", "AMBROS")
    # No remote images or tracking pixels: the wordmark is text.
    expect(mail[:html]).not_to match(/<img/i)
    expect(mail[:html].scan(/href="/).size).to eq(2)
  end

  it "summarizes scoped and view-only access by area" do
    guam = Branch.create!(slug: "invite-guam", name: "Invite Guam", territory_code: "GU", timezone: "Pacific/Guam")
    person = staff_with_roles!([ "hr", { branch: guam } ], "read-only", bound: false)
    summary = described_class.role_summary(person)
    expect(summary).to include("manage the Careers section (Invite Guam only)")
    expect(summary).to include("view the Ambros site")
    expect(summary).not_to include("Can ")
  end

  it "summarizes an Owner's access in plain words" do
    expect(envelope(staff_user: inviter)[:text]).to include("You'll be able to manage everything on the staff site")
  end

  it "uses STAFF_INVITE_FROM_EMAIL when set" do
    mail = envelope(env: live_env.merge("STAFF_INVITE_FROM_EMAIL" => "Ambros Team <team@shimizu-technology.com>"))
    expect(mail[:from]).to eq("Ambros Team <team@shimizu-technology.com>")
  end

  it "marks the subject [Test site] off live production but still addresses the real invitee" do
    mail = envelope(env: { "PLATFORM_MODE" => "preview", "EMAIL_DELIVERY_MODE" => "sandbox" })
    expect(mail[:subject]).to eq("[Test site] You're invited to the Ambros staff site")
    expect(mail[:to]).to eq([ invitee.email ])
  end

  it "shows names with markup as text in the HTML" do
    invitee.update!(full_name: "<b>Bold</b> Invitee")
    inviter.update!(full_name: "Owner <b>Lead</b>")
    html = envelope[:html]

    expect(html).to include("Hi &lt;b&gt;Bold&lt;/b&gt;,")
    expect(html).to include("Owner &lt;b&gt;Lead&lt;/b&gt; invited you")
    expect(html).not_to include("<b>")
  end

  it "escapes & and quotes in the link, in both the button and the written-out link" do
    tricky = 'https://accounts.example.test/sign-up?a=1&b="x"'
    html = described_class.build_envelope(staff_user: invitee, inviter: inviter, url: tricky, env: live_env)[:html]

    expect(html.scan('href="https://accounts.example.test/sign-up?a=1&amp;b=&quot;x&quot;"').size).to eq(2)
    expect(html).not_to include('b="x"')
  end

  it "escapes HTML in branch and store names that reach the access summary" do
    branch = Branch.create!(slug: "invite-tricky", name: "<i>North</i> & Co", territory_code: "GU", timezone: "Pacific/Guam")
    store = PickupStore.create!(slug: "invite-tricky-store", name: "<b>Store</b>", village: "Tamuning")
    person = staff_with_roles!([ "hr", { branch: branch } ], [ "pickup-staff", { store: store } ], bound: false)
    html = envelope(staff_user: person)[:html]

    expect(html).to include("&lt;i&gt;North&lt;/i&gt; &amp; Co only", "&lt;b&gt;Store&lt;/b&gt; only")
    expect(html).not_to include("<i>North", "<b>Store")
  end

  it "puts the [Test site] prefix in the HTML title too" do
    expect(envelope[:html]).to include("<title>You&#39;re invited to the Ambros staff site</title>")
    preview = envelope(env: { "PLATFORM_MODE" => "preview", "EMAIL_DELIVERY_MODE" => "sandbox" })
    expect(preview[:html]).to include("<title>[Test site] You&#39;re invited to the Ambros staff site</title>")
  end

  it "keeps the button's height on the cell (for Outlook) and opens links without an opener or referrer" do
    html = envelope[:html]
    expect(html).to match(/<td align="center" bgcolor="#B71D20" style="padding:14px 28px;/)
    expect(html.scan('rel="noopener noreferrer"').size).to eq(2)
  end

  describe ".valid_url?" do
    it "accepts a plain https link to a real host" do
      expect(described_class.valid_url?("https://accounts.example.test/sign-up?__clerk_ticket=abc")).to be(true)
    end

    {
      "plain http" => "http://accounts.example.test/sign-up?__clerk_ticket=abc",
      "no host" => "https:///sign-up",
      "userinfo" => "https://evil@accounts.example.test/x",
      "javascript:" => "javascript:alert(1)",
      "a space" => "https://accounts.example.test/sign up",
      "a newline" => "https://accounts.example.test/x\nBcc: other",
      "a control character" => "https://accounts.example.test/x\u0000",
      "relative" => "/sign-up",
      "blank" => "",
      "nil" => nil
    }.each do |label, url|
      it "refuses #{label}" do
        expect(described_class.valid_url?(url)).to be(false)
      end
    end
  end

  it "falls back to the configured length when Clerk sends no expiry" do
    expect(envelope(at: nil)[:text]).to include("This link works for #{ClerkInvitationClient::EXPIRES_IN_DAYS} days.")
  end

  describe ".deliver" do
    let(:env) { live_env.merge("RESEND_API_KEY" => "synthetic-resend-placeholder") }

    it "posts from, to, subject, text and html to Resend" do
      sent = nil
      allow(ResendEmailClient).to receive(:post) do |envelope:, api_key:|
        sent = envelope
        ResendEmailClient::Response.new(delivered: true, status: "delivered", message_id: "re_synthetic", error_class: nil)
      end

      result = described_class.deliver(staff_user: invitee, inviter: inviter, url: url, expires_at: expires_at, env: env)
      expect(result.delivered).to be(true)
      expect(sent.keys).to contain_exactly(:from, :to, :subject, :text, :html)
    end

    it "refuses to send without a usable link, before building the email" do
      expect(ResendEmailClient).not_to receive(:post)
      expect(described_class).not_to receive(:build_envelope)
      result = described_class.deliver(staff_user: invitee, inviter: inviter, url: "http://accounts.example.test/x", env: env)
      expect(result.status).to eq("invalid_url")
    end

    it "reports skipped_unconfigured without RESEND_API_KEY, before building the email" do
      expect(described_class).not_to receive(:build_envelope)
      result = described_class.deliver(staff_user: invitee, inviter: inviter, url: url, env: live_env)
      expect(result).to have_attributes(delivered: false, status: "skipped_unconfigured")
    end
  end

  describe ResendEmailClient do
    it "sends html only when the envelope has it" do
      bodies = []
      http = instance_double(Net::HTTP)
      allow(http).to receive(:use_ssl=)
      allow(http).to receive(:open_timeout=)
      allow(http).to receive(:read_timeout=)
      ok = instance_double(Net::HTTPOK, code: "200", body: '{"id":"re_synthetic"}')
      allow(ok).to receive(:is_a?).with(Net::HTTPSuccess).and_return(true)
      allow(http).to receive(:request) do |req|
        bodies << JSON.parse(req.body)
        ok
      end
      allow(Net::HTTP).to receive(:new).with("api.resend.com", 443).and_return(http)

      base = { from: "a@shimizu-technology.com", to: [ "b@example.test" ], subject: "S", text: "T", sandbox_rerouted: true }
      described_class.post(envelope: base, api_key: "synthetic")
      described_class.post(envelope: base.merge(html: "<p>H</p>"), api_key: "synthetic")

      expect(bodies[0].keys).to contain_exactly("from", "to", "subject", "text")
      expect(bodies[1]["html"]).to eq("<p>H</p>")
    end
  end
end
