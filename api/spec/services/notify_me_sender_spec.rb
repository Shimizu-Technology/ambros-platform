require "rails_helper"

# Slice N3: telling members who tapped Notify me (NotifyMeSender, LC-27, §4.4).
RSpec.describe NotifyMeSender, type: :request do
  let(:promotion) { create_promotion!(brands: [ promo_brand("spec-sender-lager") ], starts_at: 1.hour.from_now) }
  let(:item) { shop_item!(slug: "spec-sender-hat", stock: 0) }
  let(:live) { promotion.starts_at + 1.minute }

  before do
    stub_env("EMAIL_DELIVERY_MODE" => nil, "RESEND_API_KEY" => "re_spec_key", "PLATFORM_MODE" => nil)
    # The emails sign off with the HQ address from the seeded guam-hq island. A missing seed is a
    # broken test database, so it fails here instead of quietly skipping (p3.02).
    hq = Branch.find_by(slug: MemberEmail::HQ_SLUG)
    raise "needs the seeded guam-hq island: run RAILS_ENV=test bin/rails db:prepare" unless hq

    hq.update_columns(address: "Sample address, Harmon Industrial Park\nTamuning, Guam 96913")
  end

  def deliveries = NotificationDelivery.where(alert_kind: "notify_me")

  # This example's own send entries: audit_logs is append-only, so committed specs (the race spec)
  # leave theirs behind.
  def sent_logs(target)
    AuditLog.where(action: "notify_me.sent", target_type: target.class.name, target_id: target.id.to_s)
  end

  it "tells an opted-in, confirmed member in the app and by email, with unsubscribe headers and the address" do
    sent = capture_member_emails!
    member = email_member!(demo_phone(81), email: "fan@example.test")
    interest = notify_interest!(member, promotion)

    outcome = travel_to(live) { described_class.sweep! }
    expect(outcome.fetch([ "promotion", promotion.id ])).to have_attributes(notified: 1, emailed: 1, skipped: 0)
    expect(interest.reload).to have_attributes(notified_at: be_present, channels: %w[in_app email])

    run_member_email_jobs!("notify_me")
    mail = sent.sole
    expect(mail[:subject]).to eq("[Test site] Spec Watch Party has started")
    expect(mail[:text]).to include("“Spec Watch Party” has started.", "Open Drop to see it.",
                                   "Ambros Inc. · Sample address, Harmon Industrial Park, Tamuning, Guam 96913",
                                   "Stop these emails: http://localhost:3000/api/v1/public/unsubscribe/",
                                   "Do not forward to anyone under 21")
    expect(mail[:headers]).to include("List-Unsubscribe-Post" => "List-Unsubscribe=One-Click")
    expect(mail[:headers]["List-Unsubscribe"]).to match(%r{\A<http://localhost:3000/api/v1/public/unsubscribe/[^>]+>\z})
    expect(mail).not_to have_key(:idempotency_text)
    expect(StaffAlertEmail.route_for("notify_me", interest).addresses).to eq([ "fan@example.test" ])
    expect(deliveries.sole.status).to eq("delivered")

    log = sent_logs(promotion).sole
    expect(log).to have_attributes(actor_role: "system", target_type: "Promotion", target_id: promotion.id.to_s)
    expect(log.metadata_json).to include("notified" => 1, "mailed" => 1, "skipped" => 0)
  end

  it "sends the one-click unsubscribe that the email carries" do
    sent = capture_member_emails!
    member = email_member!(demo_phone(82), email: "fan@example.test")
    notify_interest!(member, promotion)
    travel_to(live) { described_class.sweep! }
    run_member_email_jobs!("notify_me")

    url = sent.sole[:headers]["List-Unsubscribe"][1..-2]
    post URI.parse(url).path, params: "List-Unsubscribe=One-Click",
                              headers: { "Content-Type" => "application/x-www-form-urlencoded" }
    expect(response).to have_http_status(:ok)
    expect(member.reload.email_marketing_opt_in).to be(false)
    expect(MarketingEligibility.check(member, "email").reason).to eq(:not_opted_in)
  end

  it "sends byte-identical retries: one unsubscribe link per delivery, in the body and the header" do
    member = email_member!(demo_phone(83), email: "fan@example.test")
    notify_interest!(member, promotion)
    travel_to(live) { described_class.sweep! }
    attempts = []
    StaffAlertEmail.custom_sender = ->(mail) { attempts << mail; { status: "network_error" } }
    delivery = deliveries.sole
    2.times do
      StaffAlertJob.perform_now(delivery.id)
    rescue StaffAlertJob::RetryableFailure
      nil
    end
    expect(attempts.size).to eq(2)
    expect(attempts.first).to eq(attempts.last)
    token = delivery.reload.link_token
    expect(attempts.first[:text]).to include("/unsubscribe/#{token}")
    expect(attempts.first[:headers]["List-Unsubscribe"]).to end_with("/unsubscribe/#{token}>")
    # Stored encrypted, never as the plain token.
    raw = NotificationDelivery.connection.select_value("SELECT link_token FROM notification_deliveries WHERE id = #{delivery.id}")
    expect(raw).not_to include(token)
  end

  it "sends member email from Current Guam, never Ambros Staff Admin" do
    sent = capture_member_emails!
    member = email_member!(demo_phone(95), email: "fan@example.test")
    notify_interest!(member, promotion)
    travel_to(live) { described_class.sweep! }
    run_member_email_jobs!("notify_me")
    expect(sent.sole[:from]).to eq("Current Guam <noreply@shimizu-technology.com>")

    stub_env("MEMBER_EMAIL_FROM" => "Current Guam <rewards@example.test>")
    interest = NotifyInterest.find_by(consumer_account: member)
    StaffAlertEmail.deliver("notify_me", interest, link_token: deliveries.sole.link_token)
    expect(sent.last[:from]).to eq("Current Guam <rewards@example.test>")
  end

  it "skips the email and the notice when the target was deleted after the send" do
    sent = capture_member_emails!
    member = email_member!(demo_phone(96), email: "fan@example.test")
    notify_interest!(member, item)
    item.update_columns(stock_qty: 2)
    described_class.sweep!
    item.reward_item_categories.delete_all
    RewardItem.where(id: item.id).delete_all

    run_member_email_jobs!("notify_me")
    expect(sent).to be_empty
    expect(deliveries.sole).to have_attributes(status: "skipped", error_code: "target_gone")
    expect(described_class.notice_for(member)).to be_nil
  end

  it "stops waiting on a promotion that ended or was turned off before it started" do
    ended = create_promotion!(brands: [ promo_brand("spec-sender-lager") ], starts_at: 2.days.from_now,
                              ends_at: 3.days.from_now)
    off = create_promotion!(brands: [ promo_brand("spec-sender-lager") ], starts_at: 2.days.from_now)
    still = create_promotion!(brands: [ promo_brand("spec-sender-lager") ], starts_at: 2.days.from_now)
    rows = [ ended, off, still ].each_with_index.map do |target, n|
      notify_interest!(create_active_member!(demo_phone(97 + n)), target)
    end
    off.update!(active: false)

    travel_to(4.days.from_now - 12.hours) { described_class.sweep! }
    expect(rows.map { |row| row.reload.cancel_reason }).to eq([ "target_closed", "target_closed", nil ])
    expect(rows.last.notified_at).to be_present
  end

  it "claims only interests that existed when the batch saw the target ready" do
    early = notify_interest!(create_active_member!(demo_phone(102)), item)
    late = notify_interest!(create_active_member!(demo_phone(103)), item)
    # Asked after the check (it sold out again, and they asked then): waits for the next restock.
    late.update_columns(created_at: 1.minute.from_now)
    item.update_columns(stock_qty: 1)

    described_class.sweep!
    expect(early.reload.notified_at).to be_present
    expect(late.reload.active?).to be(true)

    travel(2.minutes) { described_class.sweep! }
    expect(late.reload.notified_at).to be_present
  end

  it "leaves an interest made while a batch checks the target for a later batch" do
    early = notify_interest!(create_active_member!(demo_phone(104)), item)
    item.update_columns(stock_qty: 1)
    during = nil
    allow(described_class).to receive(:ready_scope).and_wrap_original do |original, *args|
      # Committed while the check runs: a moment after the batch started looking.
      during ||= begin
        sleep 0.002
        notify_interest!(create_active_member!(demo_phone(105)), item)
      end
      original.call(*args)
    end

    expect(described_class.claim_batch!("reward_item", item.id, Time.current)).to include(notified: 1)
    expect(early.reload.notified_at).to be_present
    expect(during.reload.active?).to be(true)
  end

  it "stops a batch when the item sold out again before it was claimed" do
    member = create_active_member!(demo_phone(101))
    interest = notify_interest!(member, item)
    expect(described_class.claim_batch!("reward_item", item.id, Time.current)).to be_nil
    expect(interest.reload.active?).to be(true)
  end

  it "gives an unconfirmed or suppressed address the in-app notice only" do
    unconfirmed = email_member!(demo_phone(84), email: "new@example.test", confirmed: false)
    suppressed = email_member!(demo_phone(85), email: "shared@example.test")
    # Someone else on the same address unsubscribed it since.
    other = email_member!(demo_phone(86), email: "shared@example.test")
    ActiveRecord::Base.transaction do
      ConsentRecorder.opt_out!(account: other, channel: "email", source: "unsubscribe_link", at: Time.current)
    end
    no_email = create_active_member!(demo_phone(87))
    rows = [ unconfirmed, suppressed, no_email ].map { |account| notify_interest!(account, item) }

    item.update_columns(stock_qty: 4)
    outcome = described_class.sweep!.fetch([ "reward_item", item.id ])
    expect(outcome).to have_attributes(notified: 3, emailed: 0)
    expect(rows.map { |row| row.reload.channels }).to all(eq(%w[in_app]))
    expect(deliveries).to be_empty
    expect(described_class.notice_for(unconfirmed)[:text]).to eq("“Spec Sender Hat” is back in stock. Open Shop to get yours.")
  end

  it "skips a paused or closed member, and never tells anyone twice" do
    told = create_active_member!(demo_phone(88))
    paused = create_active_member!(demo_phone(89))
    closed = create_active_member!(demo_phone(90))
    rows = [ told, paused, closed ].map { |account| notify_interest!(account, promotion) }
    paused.update!(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec pause")
    # A closure cancels its own interests; this one closed without going through it.
    closed.anonymize!

    first = travel_to(live) { described_class.sweep! }
    expect(first.fetch([ "promotion", promotion.id ])).to have_attributes(notified: 1, skipped: 2)
    expect(rows.map(&:reload).map { |row| [ row.notified_at.present?, row.cancel_reason ] })
      .to eq([ [ true, nil ], [ false, "member_inactive" ], [ false, "account_closed" ] ])
    expect(described_class.notice_for(paused)).to be_nil

    again = travel_to(live + 10.minutes) { described_class.sweep! }
    expect(again).to eq({})
    expect(NotifyInterest.notified.count).to eq(1)
    expect(sent_logs(promotion).count).to eq(1)
  end

  it "waits until the promotion starts or the item is back, and drops interests on a deleted target" do
    notify_interest!(create_active_member!(demo_phone(91)), promotion)
    gone = notify_interest!(create_active_member!(demo_phone(92)), item)
    expect(described_class.sweep!).to eq({})
    expect(NotifyInterest.active.count).to eq(2)

    item.reward_item_categories.delete_all
    RewardItem.where(id: item.id).delete_all
    described_class.sweep!
    expect(gone.reload.cancel_reason).to eq("target_gone")
    expect(NotifyInterest.active.count).to eq(1)
  end

  it "skips the email at send time when the member turned emails off after the batch" do
    sent = capture_member_emails!
    member = email_member!(demo_phone(93), email: "fan@example.test")
    notify_interest!(member, promotion)
    travel_to(live) { described_class.sweep! }
    ActiveRecord::Base.transaction do
      ConsentRecorder.opt_out!(account: member, channel: "email", source: "preferences", at: Time.current)
    end
    run_member_email_jobs!("notify_me")
    expect(sent).to be_empty
    expect(deliveries.sole).to have_attributes(status: "skipped", error_code: "not_allowed")
  end

  it "cancels a closed member's waiting interests" do
    member = create_active_member!(demo_phone(94))
    interest = notify_interest!(member, promotion)
    ConsumerAccountClosure.call(account: member)
    expect(interest.reload).to have_attributes(cancel_reason: "account_closed", notified_at: nil)
  end
end
