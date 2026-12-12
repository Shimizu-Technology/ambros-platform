require "rails_helper"

# Slice N4: sending a campaign (EmailCampaignSender): eligibility checked again at send time, the
# frequency cap, one email per member per campaign, the unsubscribe link, and no PII in logs.
RSpec.describe EmailCampaignSender, type: :request do
  let(:author) { staff_with_roles!("owner") }

  before do
    stub_env("EMAIL_DELIVERY_MODE" => nil, "RESEND_API_KEY" => "re_spec_key", "PLATFORM_MODE" => nil,
             "EMAIL_CAMPAIGN_CAP_DAYS" => nil)
    hq = Branch.find_by(slug: MemberEmail::HQ_SLUG)
    # A missing seed is a broken test database: fail, don't skip (p3.02).
    raise "needs the seeded guam-hq island: run RAILS_ENV=test bin/rails db:seed" if hq.nil?
    hq.update_columns(address: "Sample address, Harmon Industrial Park\nTamuning, Guam 96913")
  end

  def campaign!(segment: { "kind" => "all_opted_in" }, subject: "Spec Summer Sips")
    EmailCampaign.create!(subject: subject, preheader: "Cold ones this weekend", body_markdown: "**Hello** members.\n\n- One\n- Two",
                          segment: segment, status: "approved", created_by_staff_user: author,
                          approved_by_staff_user: author, approved_at: Time.current)
  end

  def send!(campaign)
    described_class.start!(campaign)
    described_class.run!(campaign.id)
    campaign.reload
  end

  def row_for(campaign, member) = campaign.recipients.find_by(consumer_account_id: member.id)

  it "sends once to each eligible member, with the template, unsubscribe headers and an idempotency key" do
    sent = capture_member_emails!
    fan = email_member!(demo_phone(401), email: "fan401@example.test")
    campaign = send!(campaign!)

    expect(campaign.status).to eq("sent")
    mail = sent.sole
    expect(mail[:subject]).to eq("[Test site] Spec Summer Sips")
    expect(mail[:html]).to include("<strong>Hello</strong>", "<ul", "Current Guam", "Do not forward to anyone under 21",
                                   "Ambros Inc. · Sample address", "Cold ones this weekend")
    expect(mail[:text]).to include("Unsubscribe: http://localhost:3000/api/v1/public/unsubscribe/")
    expect(mail[:headers]).to include("List-Unsubscribe-Post" => "List-Unsubscribe=One-Click")
    expect(mail[:idempotency_key]).to start_with("email-campaign-#{PlatformMode.current}-#{row_for(campaign, fan).id}-")
    expect(row_for(campaign, fan)).to have_attributes(status: "sent", provider_message_id: "re_spec_1", sandboxed: true)

    # Running again sends nothing more.
    described_class.run!(campaign.id)
    EmailCampaignSendJob.perform_now(campaign.id)
    expect(sent.size).to eq(1)
  end

  it "checks eligibility again at send time, after the audience was built" do
    sent = capture_member_emails!
    stays = email_member!(demo_phone(402), email: "stays@example.test")
    leaves = email_member!(demo_phone(403), email: "leaves@example.test")
    campaign = campaign!
    described_class.start!(campaign)
    described_class.build_recipients!(campaign.reload)
    expect(campaign.recipients.count).to be >= 2

    ConsumerAuthLock.for_account(leaves) do |locked, at|
      ConsentRecorder.opt_out!(account: locked, channel: "email", source: "preferences", at: at)
    end
    described_class.run!(campaign.id)

    expect(sent.map { |m| m[:text] }.size).to eq(1)
    expect(row_for(campaign, stays).status).to eq("sent")
    expect(row_for(campaign, leaves)).to have_attributes(status: "skipped", skip_reason: "not_opted_in")
  end

  it "skips members who aren't eligible, each with its reason" do
    capture_member_emails!
    unconfirmed = email_member!(demo_phone(404), email: "unconfirmed@example.test", confirmed: false)
    abroad = email_member!("+1415555#{format('%04d', 142)}", email: "abroad@example.test")
    paused = email_member!(demo_phone(405), email: "paused@example.test")
    campaign = campaign!
    described_class.start!(campaign)
    described_class.build_recipients!(campaign.reload)
    paused.update_columns(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec pause")
    described_class.run!(campaign.id)

    expect(row_for(campaign, unconfirmed).skip_reason).to eq("email_unverified")
    expect(row_for(campaign, abroad).skip_reason).to eq("outside_islands")
    expect(row_for(campaign, paused).skip_reason).to eq("not_active")
  end

  it "keeps going after a batch where everyone was skipped" do
    stub_const("EmailCampaignSender::BATCH_SIZE", 1)
    sent = capture_member_emails!
    email_member!(demo_phone(412), email: "first412@example.test", confirmed: false)
    email_member!(demo_phone(413), email: "second413@example.test")
    campaign = send!(campaign!)
    expect(sent.size).to eq(1)
    expect(campaign.status).to eq("sent")
  end

  it "holds to one campaign per member per 3 days, counting who was skipped" do
    sent = capture_member_emails!
    fan = email_member!(demo_phone(406), email: "fan406@example.test")
    send!(campaign!(subject: "Spec first"))
    second = send!(campaign!(subject: "Spec second"))

    expect(sent.count { |m| m[:subject].include?("Spec second") }).to eq(0)
    expect(row_for(second, fan)).to have_attributes(status: "skipped", skip_reason: "frequency_cap")
    expect(described_class.counts(second)[:skipped_by_reason]).to include("frequency_cap" => 1)

    travel 3.days + 1.minute do
      third = send!(campaign!(subject: "Spec third"))
      expect(row_for(third, fan).status).to eq("sent")
    end
  end

  it "reads the cap from EMAIL_CAMPAIGN_CAP_DAYS, falling back to 3 days" do
    stub_env("EMAIL_CAMPAIGN_CAP_DAYS" => "7")
    expect(described_class.cap_days).to eq(7)
    stub_env("EMAIL_CAMPAIGN_CAP_DAYS" => "0")
    expect(described_class.cap_days).to eq(3)
    stub_env("EMAIL_CAMPAIGN_CAP_DAYS" => "lots")
    expect(described_class.cap_days).to eq(3)
  end

  it "retries a busy email service with the same bytes, then sends" do
    attempts = []
    StaffAlertEmail.custom_sender = lambda do |mail|
      attempts << mail
      attempts.size == 1 ? { status: "rejected_http_503" } : { status: "delivered", id: "re_retry" }
    end
    fan = email_member!(demo_phone(407), email: "fan407@example.test")
    campaign = campaign!
    described_class.start!(campaign)
    expect(described_class.run!(campaign.id)).to eq(:retry_later)
    expect(row_for(campaign, fan)).to have_attributes(status: "queued", error_code: "provider_unavailable")

    travel described_class::RETRY_WAIT + 1.second do
      expect(described_class.run!(campaign.id)).to eq(:done)
    end
    expect(attempts.size).to eq(2)
    expect(attempts.first).to eq(attempts.last)
    expect(row_for(campaign, fan)).to have_attributes(status: "sent", attempts: 2)
  end

  it "re-sends a claim left by a job that died, with the same idempotency key" do
    attempts = []
    StaffAlertEmail.custom_sender = ->(mail) { attempts << mail; { status: "delivered", id: "re_#{attempts.size}" } }
    fan = email_member!(demo_phone(408), email: "fan408@example.test")
    campaign = campaign!
    described_class.start!(campaign)
    described_class.build_recipients!(campaign.reload)
    claimed = described_class.claim_batch!(campaign, Time.current).to_send
    expect(claimed.map(&:consumer_account_id)).to include(fan.id)
    described_class.deliver!(claimed.find { |r| r.consumer_account_id == fan.id }, campaign)
    first_key = attempts.last[:idempotency_key]
    row_for(campaign, fan).update_columns(status: "sending", claimed_at: 1.hour.ago)

    described_class.run!(campaign.id)
    expect(attempts.last[:idempotency_key]).to eq(first_key)
    expect(row_for(campaign, fan).status).to eq("sent")
  end

  it "checks a reclaimed stale claim again, and never sends to a member who opted out since" do
    sent = capture_member_emails!
    fan = email_member!(demo_phone(414), email: "fan414@example.test")
    campaign = campaign!
    described_class.start!(campaign)
    described_class.build_recipients!(campaign.reload)
    # A job claimed the row and died before the email left.
    row_for(campaign, fan).update_columns(status: "sending", claimed_at: 1.hour.ago, attempts: 1)
    ConsumerAuthLock.for_account(fan) do |locked, at|
      ConsentRecorder.opt_out!(account: locked, channel: "email", source: "preferences", at: at)
    end

    described_class.run!(campaign.id)
    expect(sent).to be_empty
    expect(row_for(campaign, fan)).to have_attributes(status: "skipped", skip_reason: "not_opted_in")
    expect(campaign.reload.status).to eq("sent")
  end

  it "gives up on a claim that kept dying mid-send instead of reclaiming it forever" do
    sent = capture_member_emails!
    fan = email_member!(demo_phone(415), email: "fan415@example.test")
    campaign = campaign!
    described_class.start!(campaign)
    described_class.build_recipients!(campaign.reload)
    row_for(campaign, fan).update_columns(status: "sending", claimed_at: 1.hour.ago, attempts: described_class::MAX_ATTEMPTS)

    expect(described_class.run!(campaign.id)).to eq(:done)
    expect(sent).to be_empty
    expect(row_for(campaign, fan)).to have_attributes(status: "failed", error_code: "unexpected")
  end

  it "stopping settles stale claims, and a retry after the stop is skipped, not queued" do
    StaffAlertEmail.custom_sender = ->(_mail) { { status: "rejected_http_503" } }
    stale = email_member!(demo_phone(416), email: "stale416@example.test")
    live = email_member!(demo_phone(417), email: "live417@example.test")
    campaign = campaign!
    described_class.start!(campaign)
    described_class.build_recipients!(campaign.reload)
    row_for(campaign, stale).update_columns(status: "sending", claimed_at: 1.hour.ago, attempts: 1)
    in_flight = row_for(campaign, live)
    in_flight.update_columns(status: "sending", claimed_at: Time.current, attempts: 1)

    described_class.stop!(campaign)
    expect(row_for(campaign, stale)).to have_attributes(status: "skipped", skip_reason: "stopped")
    # The live job's send now fails with a passing error: it must not go back to the queue.
    described_class.deliver!(in_flight.reload, campaign)
    expect(in_flight.reload).to have_attributes(status: "skipped", skip_reason: "stopped")
    expect(campaign.recipients.where(status: %w[queued sending])).to be_empty
  end

  it "settles a stopped campaign's claims a dead job left behind" do
    fan = email_member!(demo_phone(418), email: "fan418@example.test")
    campaign = campaign!
    described_class.start!(campaign)
    described_class.build_recipients!(campaign.reload)
    row_for(campaign, fan).update_columns(status: "sending", claimed_at: Time.current, attempts: 1)
    described_class.stop!(campaign)
    expect(row_for(campaign, fan).status).to eq("sending")

    EmailCampaignDueJob.perform_now(now: Time.current + described_class::STALE_CLAIM + 1.minute)
    expect(row_for(campaign, fan)).to have_attributes(status: "skipped", skip_reason: "stopped")
  end

  it "stops: rows not yet claimed are skipped" do
    capture_member_emails!
    email_member!(demo_phone(409), email: "fan409@example.test")
    campaign = campaign!
    described_class.start!(campaign)
    described_class.build_recipients!(campaign.reload)
    described_class.stop!(campaign)
    expect(described_class.run!(campaign.id)).to eq(:stopped)
    expect(campaign.reload.status).to eq("stopped")
    expect(campaign.recipients.pluck(:skip_reason).uniq).to eq([ "stopped" ])
  end

  it "opts the member out through the link in the campaign email" do
    sent = capture_member_emails!
    fan = email_member!(demo_phone(410), email: "fan410@example.test")
    send!(campaign!)

    url = sent.sole[:headers]["List-Unsubscribe"][1..-2]
    expect(sent.sole[:html]).to include(url)
    post URI.parse(url).path, params: "List-Unsubscribe=One-Click",
                              headers: { "Content-Type" => "application/x-www-form-urlencoded" }
    expect(response).to have_http_status(:ok)
    expect(fan.reload.email_marketing_opt_in).to be(false)
    expect(MarketingEligibility.allowed?(fan, "email")).to be(false)
  end

  it "writes no phone, email or token to the log or the audit entry" do
    capture_member_emails!
    email_member!(demo_phone(411), email: "secret411@example.test")
    StaffAlertEmail.custom_sender = ->(_mail) { { status: "rejected_http_422" } }
    campaign = campaign!
    log = capture_rails_log do
      described_class.start!(campaign)
      described_class.run!(campaign.id)
    end
    expect(log).not_to include("secret411", demo_phone(411), "671555")
    entry = AuditLog.where(action: "email_campaign.sent", target_id: campaign.id.to_s).sole
    expect(entry.metadata_json.to_json).not_to include("secret411", "671555", "@")
    expect(entry.metadata_json).to include("failed" => 1)
  end
end
