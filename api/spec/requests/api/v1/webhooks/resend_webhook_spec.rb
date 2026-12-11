require "rails_helper"

# Slice N4 (PR B): Resend's delivery webhook. Only a correctly signed, recent message is applied,
# once; a hard bounce or a complaint suppresses the address; the campaign report counts it all;
# nothing from the message is logged.
RSpec.describe "Resend webhook and campaign tracking", type: :request do
  let(:secret_key) { "spec-webhook-key-0123456789abcdef" }
  let(:secret) { "whsec_#{Base64.strict_encode64(secret_key)}" }
  let(:author) { staff_with_roles!("owner") }

  before do
    configure_test_clerk_jwks!
    stub_env("EMAIL_DELIVERY_MODE" => nil, "RESEND_API_KEY" => "re_spec_key", "PLATFORM_MODE" => nil,
             "RESEND_WEBHOOK_SECRET" => secret)
    Branch.find_by(slug: MemberEmail::HQ_SLUG)&.update_columns(address: "Sample address\nTamuning, Guam 96913")
  end

  def sent_campaign!(member)
    capture_member_emails!
    campaign = EmailCampaign.create!(subject: "Spec tracked", body_markdown: "Hi", segment: { "kind" => "all_opted_in" },
                                     status: "approved", created_by_staff_user: author, approved_by_staff_user: author,
                                     approved_at: Time.current)
    EmailCampaignSender.start!(campaign)
    EmailCampaignSender.run!(campaign.id)
    # The test environment always sends to the test inbox; these rows stand for live sends.
    campaign.recipients.update_all(sandboxed: false)
    row = campaign.recipients.find_by!(consumer_account_id: member.id)
    expect(row.status).to eq("sent")
    [ campaign, row ]
  end

  def sign(id, timestamp, body, key: secret_key)
    "v1,#{Base64.strict_encode64(OpenSSL::HMAC.digest('SHA256', key, "#{id}.#{timestamp}.#{body}"))}"
  end

  def deliver!(type, email_id, id: "msg_#{SecureRandom.hex(6)}", timestamp: Time.current.to_i, data: {}, signature: nil)
    body = { type: type, created_at: Time.current.iso8601, data: { email_id: email_id, to: [ "x@example.test" ] }.merge(data) }.to_json
    post "/api/v1/webhooks/resend", params: body,
                                    headers: { "Content-Type" => "application/json", "svix-id" => id,
                                               "svix-timestamp" => timestamp.to_s,
                                               "svix-signature" => signature || "v0,nope #{sign(id, timestamp, body)}" }
  end

  it "records delivered, opened and clicked once each, and reports them" do
    member = email_member!(demo_phone(701), email: "fan701@example.test")
    campaign, row = sent_campaign!(member)
    deliver!("email.delivered", row.provider_message_id)
    expect(response).to have_http_status(:ok)
    deliver!("email.opened", row.provider_message_id)
    deliver!("email.opened", row.provider_message_id)
    deliver!("email.clicked", row.provider_message_id)
    expect(row.reload).to have_attributes(delivered_at: be_present, opened_at: be_present, clicked_at: be_present)

    report = EmailCampaignSender.report(campaign)
    expect(report).to include(sent: 1, delivered: 1, opened: 1, clicked: 1, bounced: 0, complained: 0, unsubscribed: 0)

    get "/api/v1/admin/email_campaigns/#{campaign.id}", headers: staff_headers(author).merge("Content-Type" => "application/json")
    expect(response.parsed_body["report"]).to include("sent" => 1, "opened" => 1, "clicked" => 1)
  end

  it "refuses a forged, unsigned, stale or wrongly keyed message, and changes nothing" do
    member = email_member!(demo_phone(702), email: "fan702@example.test")
    _, row = sent_campaign!(member)
    deliver!("email.complained", row.provider_message_id, signature: "v1,#{Base64.strict_encode64('x' * 32)}")
    expect(response).to have_http_status(:unauthorized)
    deliver!("email.complained", row.provider_message_id, signature: "")
    expect(response).to have_http_status(:unauthorized)
    body_ts = 10.minutes.ago.to_i
    deliver!("email.complained", row.provider_message_id, timestamp: body_ts)
    expect(response).to have_http_status(:unauthorized)
    id = "msg_wrong_key"
    body = { type: "email.complained", data: { email_id: row.provider_message_id } }.to_json
    post "/api/v1/webhooks/resend", params: body,
                                    headers: { "Content-Type" => "application/json", "svix-id" => id,
                                               "svix-timestamp" => Time.current.to_i.to_s,
                                               "svix-signature" => sign(id, Time.current.to_i, body, key: "other-key") }
    expect(response).to have_http_status(:unauthorized)

    expect(row.reload.complained_at).to be_nil
    expect(MarketingEligibility.allowed?(member, "email")).to be(true)
    expect(ResendWebhookEvent.where(svix_id: id)).to be_empty
  end

  it "refuses everything when the secret isn't set" do
    stub_env("RESEND_WEBHOOK_SECRET" => nil)
    deliver!("email.delivered", "re_x")
    expect(response).to have_http_status(:service_unavailable)
  end

  it "refuses everything when the secret is empty, not strict base64, or too short" do
    [ "whsec_", "whsec_!!!", "whsec_#{Base64.strict_encode64('short')}", "   " ].each do |bad|
      stub_env("RESEND_WEBHOOK_SECRET" => bad)
      id = "msg_badsecret"
      ts = Time.current.to_i
      body = { type: "email.delivered", data: { email_id: "re_x" } }.to_json
      # Signed with the empty key a lenient decode would produce.
      post "/api/v1/webhooks/resend", params: body,
                                      headers: { "Content-Type" => "application/json", "svix-id" => id,
                                                 "svix-timestamp" => ts.to_s, "svix-signature" => sign(id, ts, body, key: "") }
      expect(response).to have_http_status(:service_unavailable), bad
    end
  end

  it "answers 429 to an IP that keeps sending unsigned messages, while signed ones still go through" do
    stub_const("Rack::Attack::RESEND_WEBHOOK_FAILURE_LIMIT", 2)
    original_store = Rack::Attack.cache.store
    Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
    begin
      3.times { deliver!("email.delivered", "re_x", signature: "v1,forged") }
      expect(response).to have_http_status(:too_many_requests)
      deliver!("email.delivered", "re_not_ours")
      expect(response).to have_http_status(:ok)
    ensure
      Rack::Attack.cache.store = original_store
    end
  end

  it "keeps a hard bounce's type when it follows a soft one" do
    member = email_member!(demo_phone(711), email: "fan711@example.test")
    _, row = sent_campaign!(member)
    deliver!("email.bounced", row.provider_message_id, data: { bounce: { type: "Transient" } })
    first = row.reload.bounced_at
    deliver!("email.bounced", row.provider_message_id, data: { bounce: { type: "Permanent" } })
    expect(row.reload).to have_attributes(bounce_type: "Permanent", bounced_at: first)
    expect(MarketingEligibility.allowed?(member.reload, "email")).to be(false)
    deliver!("email.bounced", row.provider_message_id, data: { bounce: { type: "Transient" } })
    expect(row.reload.bounce_type).to eq("Permanent")
  end

  it "applies a replayed message once" do
    member = email_member!(demo_phone(703), email: "fan703@example.test")
    _, row = sent_campaign!(member)
    deliver!("email.bounced", row.provider_message_id, id: "msg_replay", data: { bounce: { type: "Permanent" } })
    expect(response.parsed_body["outcome"]).to eq("applied")
    events = ConsentEvent.where(consumer_account_id: member.id, source: "bounce").count
    deliver!("email.bounced", row.provider_message_id, id: "msg_replay", data: { bounce: { type: "Permanent" } })
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body["outcome"]).to eq("replayed")
    expect(ConsentEvent.where(consumer_account_id: member.id, source: "bounce").count).to eq(events)
  end

  it "suppresses the address on a hard bounce, but not on a soft one" do
    soft = email_member!(demo_phone(704), email: "soft704@example.test")
    hard = email_member!(demo_phone(705), email: "hard705@example.test")
    campaign, = sent_campaign!(soft)
    soft_row = campaign.recipients.find_by!(consumer_account_id: soft.id)
    hard_row = campaign.recipients.find_by!(consumer_account_id: hard.id)

    deliver!("email.bounced", soft_row.provider_message_id, data: { bounce: { type: "Transient" } })
    deliver!("email.bounced", hard_row.provider_message_id, data: { bounce: { type: "Permanent" } })

    expect(soft_row.reload).to have_attributes(bounced_at: be_present, bounce_type: "Transient")
    expect(MarketingEligibility.allowed?(soft.reload, "email")).to be(true)
    expect(MarketingEligibility.check(hard.reload, "email").reason).to eq(:not_opted_in)
    event = ConsentEvent.where(consumer_account_id: hard.id).newest_first.first
    expect(event).to have_attributes(action: "opt_out", source: "bounce", channel: "email",
                                     contact_hmac: ConsentEvent.contact_hmac("email", "hard705@example.test"))
    expect(EmailCampaignSender.report(campaign)).to include(bounced: 2)
  end

  it "suppresses the address on a spam complaint, so the next campaign skips it" do
    member = email_member!(demo_phone(706), email: "fan706@example.test")
    campaign, row = sent_campaign!(member)
    deliver!("email.complained", row.provider_message_id)
    expect(row.reload.complained_at).to be_present
    expect(ConsentEvent.where(consumer_account_id: member.id).newest_first.first)
      .to have_attributes(action: "opt_out", source: "complaint")
    expect(EmailCampaignSender.report(campaign)).to include(complained: 1)

    travel 4.days do
      next_campaign = EmailCampaign.create!(subject: "Spec next", body_markdown: "Hi", segment: { "kind" => "all_opted_in" },
                                            status: "approved", created_by_staff_user: author,
                                            approved_by_staff_user: author, approved_at: Time.current)
      EmailCampaignSender.start!(next_campaign)
      EmailCampaignSender.run!(next_campaign.id)
      expect(next_campaign.recipients.find_by(consumer_account_id: member.id)).to be_nil
    end
  end

  it "never suppresses a member over an email that went to the test inbox" do
    member = email_member!(demo_phone(707), email: "fan707@example.test")
    _, row = sent_campaign!(member)
    row.update_columns(sandboxed: true)
    deliver!("email.complained", row.provider_message_id)
    expect(row.reload.complained_at).to be_present
    expect(MarketingEligibility.allowed?(member, "email")).to be(true)
  end

  it "counts an unsubscribe through the campaign email's own link" do
    member = email_member!(demo_phone(708), email: "fan708@example.test")
    campaign, row = sent_campaign!(member)
    post "/api/v1/public/unsubscribe/#{row.link_token}", params: "List-Unsubscribe=One-Click",
                                                          headers: { "Content-Type" => "application/x-www-form-urlencoded" }
    expect(response).to have_http_status(:ok)
    expect(row.reload.unsubscribed_at).to be_present
    expect(EmailCampaignSender.report(campaign)).to include(unsubscribed: 1)
  end

  it "suppresses the address on a complaint about a Notify me email too" do
    member = email_member!(demo_phone(710), email: "fan710@example.test")
    item = shop_item!(slug: "spec-webhook-hat", stock: 0)
    interest = notify_interest!(member, item)
    delivery = NotificationDelivery.create!(alert_kind: "notify_me", subject_type: "NotifyInterest", subject_id: interest.id,
                                            reference: interest.public_reference)
    delivery.link_token!(interest)
    delivery.mark_delivered!(recipient_count: 1, sandboxed: false, message_id: "re_notify_710")

    deliver!("email.complained", "re_notify_710")
    expect(response.parsed_body["outcome"]).to eq("applied")
    expect(MarketingEligibility.check(member.reload, "email").reason).to eq(:not_opted_in)
  end

  it "ignores ids we didn't send and event types it doesn't handle" do
    deliver!("email.delivered", "re_not_ours")
    expect(response.parsed_body["outcome"]).to eq("ignored")
    deliver!("contact.created", "re_not_ours")
    expect(response.parsed_body["outcome"]).to eq("ignored")
  end

  it "logs nothing from the message" do
    member = email_member!(demo_phone(709), email: "secret709@example.test")
    _, row = sent_campaign!(member)
    data = { to: [ "secret709@example.test" ], cc: [ "cc709@example.test" ], bcc: [ "bcc709@example.test" ],
             reply_to: [ "reply709@example.test" ], open: { ipAddress: "203.0.113.9", userAgent: "UA709" },
             failed: { reason: "secret709@example.test rejected" }, tags: [ { name: "who", value: "tag709" } ] }
    log = capture_rails_log { deliver!("email.complained", row.provider_message_id, data: data) }
    expect(response).to have_http_status(:ok)
    expect(log).not_to include("secret709", "671555", "cc709", "bcc709", "reply709", "203.0.113.9", "UA709", "tag709")
  end
end
