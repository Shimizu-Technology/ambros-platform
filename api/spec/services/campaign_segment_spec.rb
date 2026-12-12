require "rails_helper"

# Slice N4: who a campaign goes to (CampaignSegment), from our own records, and the campaign email
# template (EmailCampaignTemplate), which never lets typed text become markup.
RSpec.describe CampaignSegment do
  # A missing seed is a broken test database: fail, don't skip (p3.02).
  let(:guam) { Branch.find_by(slug: "guam-hq") || raise("needs the seeded islands: run RAILS_ENV=test bin/rails db:seed") }
  let(:saipan) { Branch.find_by(slug: "saipan-marpac") || raise("needs the seeded islands: run RAILS_ENV=test bin/rails db:seed") }

  describe ".normalize" do
    it "keeps only what each kind needs, and refuses what doesn't make sense" do
      expect(described_class.normalize({ kind: "all_opted_in", extra: "x" })).to eq("kind" => "all_opted_in")
      expect(described_class.normalize({ "kind" => "inactive", "days" => "60" })).to eq("kind" => "inactive", "days" => 60)
      expect(described_class.normalize({ "kind" => "island", "branch_id" => guam.id.to_s })).to eq("kind" => "island", "branch_id" => guam.id)
      expect { described_class.normalize({ "kind" => "inactive", "days" => "0" }) }.to raise_error(described_class::Invalid)
      expect { described_class.normalize({ "kind" => "inactive", "days" => "1; drop" }) }.to raise_error(described_class::Invalid)
      expect { described_class.normalize({ "kind" => "everyone" }) }.to raise_error(described_class::Invalid, "Choose who gets this email.")
      expect { described_class.normalize({ "kind" => "list", "member_list_id" => "999999" }) }.to raise_error(described_class::Invalid)
    end
  end

  describe ".account_ids and .preview" do
    let!(:guam_fan) { email_member!(demo_phone(501), email: "g501@example.test") }
    let!(:saipan_fan) { email_member!("+1670555#{format('%04d', 101)}", email: "s501@example.test") }
    let!(:not_opted) { create_active_member!(demo_phone(502)) }

    it "picks members by island from their phone" do
      expect(described_class.account_ids({ "kind" => "island", "branch_id" => guam.id })).to include(guam_fan.id, not_opted.id)
      expect(described_class.account_ids({ "kind" => "island", "branch_id" => guam.id })).not_to include(saipan_fan.id)
      expect(described_class.account_ids({ "kind" => "island", "branch_id" => saipan.id })).to eq([ saipan_fan.id ])
    end

    it "picks members who redeemed lately, entered a drawing, wait on Notify me, or went quiet" do
      store = shop_store!(slug: "spec-seg-store")
      drawing = shop_item!(slug: "spec-seg-drawing", kind: "raffle", points: 5, stock: 1, draw_at: 1.day.from_now)
      grant_points!(guam_fan, 50)
      RewardRedemptionCreator.call(account: guam_fan, item_ref: drawing.slug, entries: 1)
      item = shop_item!(slug: "spec-seg-hat", stock: 0)
      notify_interest!(saipan_fan, item)
      expect(store).to be_present

      expect(described_class.account_ids({ "kind" => "drawing_entrants", "reward_item_id" => drawing.id })).to eq([ guam_fan.id ])
      expect(described_class.account_ids({ "kind" => "drawing_entrants" })).to eq([ guam_fan.id ])
      expect(described_class.account_ids({ "kind" => "redeemed_recently", "days" => 7 })).to eq([ guam_fan.id ])
      expect(described_class.account_ids({ "kind" => "notify_waiting", "target_type" => "reward_item", "target_id" => item.id }))
        .to eq([ saipan_fan.id ])
      travel 61.days do
        grant_points!(guam_fan, 5)
        inactive = described_class.account_ids({ "kind" => "inactive", "days" => 60 })
        expect(inactive).to include(saipan_fan.id, not_opted.id)
        expect(inactive).not_to include(guam_fan.id)
      end
    end

    it "takes members from an imported list only" do
      list = MemberList.create!(name: "Spec night market", created_by_staff_user: staff_with_roles!("owner"))
      MemberListEntry.create!(member_list: list, consumer_account: saipan_fan, consent_source: "Sign-up sheet", created_at: Time.current)
      expect(described_class.account_ids({ "kind" => "list", "member_list_id" => list.id })).to eq([ saipan_fan.id ])
    end

    it "gives the same answer in bulk as MarketingEligibility.check gives one at a time" do
      unconfirmed = email_member!(demo_phone(503), email: "u503@example.test", confirmed: false)
      opted_out = email_member!(demo_phone(504), email: "o504@example.test")
      ConsumerAuthLock.for_account(opted_out) do |locked, at|
        ConsentRecorder.opt_out!(account: locked, channel: "email", source: "preferences", at: at)
      end
      shared = email_member!(demo_phone(505), email: "g501@example.test")
      accounts = [ guam_fan, saipan_fan, not_opted, unconfirmed, opted_out.reload, shared ].map(&:reload)

      bulk = MarketingEligibility.check_many(accounts, "email")
      accounts.each { |a| expect(bulk.fetch(a.id)).to eq(MarketingEligibility.check(a, "email")) }
      expect(bulk.values.map(&:reason)).to include(nil, :no_contact, :email_unverified, :not_opted_in, :suppressed)
    end

    it "calls a missing account not active" do
      expect(described_class.ineligible_reason(nil)).to eq("not_active")
    end

    it "previews with a fixed number of consent queries, however many members" do
      6.times { |n| email_member!(demo_phone(510 + n), email: "q#{n}@example.test") }
      queries = []
      sub = ActiveSupport::Notifications.subscribe("sql.active_record") do |*, payload|
        queries << payload[:sql] if payload[:sql].include?("consent_events")
      end
      described_class.preview({ "kind" => "all_opted_in" })
      ActiveSupport::Notifications.unsubscribe(sub)
      expect(queries.size).to eq(2)
    end

    it "previews the count, who could get it today and why the rest can't, with masked codes only" do
      result = described_class.preview({ "kind" => "island", "branch_id" => guam.id })
      expect(result.count).to be >= 2
      expect(result.eligible_count).to be >= 1
      expect(result.not_eligible).to include("no_contact" => be >= 1)
      expect(result.sample).to include(guam_fan.masked_reference)
      expect(result.sample.join).not_to include("g501", "671555", guam_fan.public_reference)
    end
  end
end

RSpec.describe EmailCampaignTemplate do
  def render(body, preheader: nil)
    campaign = EmailCampaign.new(subject: "Spec <subject>", preheader: preheader, body_markdown: body)
    described_class.render(campaign, unsubscribe_url: "https://api.example.test/api/v1/public/unsubscribe/tok",
                                     address: "Ambros Inc. · Sample address", app_url: "https://app.example.test")
  end

  it "renders bold, italic, lists and safe links, and escapes everything else" do
    out = render("**Big** *news* & <script>alert(1)</script>\n\n- [Shop](/shop)\n- [Bad](javascript:alert(1))\n\n1. <https://example.test/a>")
    html = out[:html]
    expect(html).to include("<strong>Big</strong>", "<em>news</em>", "&amp;", "&lt;script&gt;")
    expect(html).not_to include("<script>")
    expect(html).to include('href="https://app.example.test/shop"', 'href="https://example.test/a"')
    expect(html).not_to include("javascript:")
    expect(html).to include("<ul", "<ol", "Bad")
    expect(html).to include("<title>Spec &lt;subject&gt;</title>")
  end

  it "always carries the 21+ line, why they got it, the unsubscribe link and the address" do
    out = render("Hello", preheader: "Cold ones")
    [ out[:html], out[:text] ].each do |body|
      expect(body).to include("Do not forward to anyone under 21", "said yes to emails",
                              "https://api.example.test/api/v1/public/unsubscribe/tok", "Ambros Inc. · Sample address")
    end
    expect(out[:text]).to start_with("Cold ones\n\nHello")
    expect(out[:text]).to include("Unsubscribe: https://api.example.test/api/v1/public/unsubscribe/tok")
  end
end
