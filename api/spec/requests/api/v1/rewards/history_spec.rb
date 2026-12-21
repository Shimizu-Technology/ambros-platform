require "rails_helper"

# Slice M5: a member's own points history in the Current Guam app.
RSpec.describe "GET /api/v1/rewards/history", type: :request do
  let!(:store) { shop_store!(slug: "spec-history-store") }
  let!(:towel) { shop_item!(slug: "spec-history-towel", points: 40, stock: 5) }
  let!(:drawing) { shop_item!(slug: "spec-history-drawing", kind: "raffle", points: 5, stock: 1, draw_at: 10.days.from_now) }
  let!(:member) { create_active_member!(demo_phone(41)) }
  let!(:other) { create_active_member!(demo_phone(42)) }
  let(:staff) { staff_with_roles!("owner") }
  let(:headers) { json_headers(bearer(member_access_token(member))) }

  def book(account)
    RewardRedemptionCreator.call(account: account, item_ref: towel.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store).iso8601, pickup_window: "am").redemption
  end

  def adjust(account, points, reason: "scan_failed")
    AdminMemberActions.adjust_points!(account: account, staff_user: staff, owner: false, points: points,
                                      reason: reason, note: "Synthetic Staff said hi to the member", request_key: SecureRandom.uuid)
  end

  def history(params = {}, as: headers)
    get "/api/v1/rewards/history", params: params, headers: as
  end

  it "lists only the member's own rows, newest first, in plain words" do
    grant_points!(member, 100)
    grant_points!(other, 70)
    kept = book(member)
    staff_cancelled = book(member)
    RewardRedemptionRefund.cancel!(redemption: staff_cancelled, source: "staff", staff_user: staff)
    adjust(member, 15)

    history
    expect(response).to have_http_status(:ok)
    expect(response.headers["Cache-Control"]).to include("no-store")
    body = response.parsed_body
    rows = body["history"]
    expect(body["points_balance"]).to eq(100 - 40 - 40 + 40 + 15)
    expect(rows.map { |r| r["points"] }).to eq([ 15, 40, -40, -40, 100 ])
    expect(rows.pluck("id")).to eq(rows.pluck("id").sort.reverse)
    expect(RewardLedgerEntry.where(id: rows.pluck("id")).pluck(:consumer_account_id).uniq).to eq([ member.id ])

    adjustment, refund, cancelled_spend, kept_spend, scan = rows
    expect(adjustment).to include("title" => "Adjusted by Current Guam: scan failed", "detail" => nil,
                                  "notice" => "Current Guam added 15 points (scan failed).")
    expect(refund["title"]).to eq("Points back: #{towel.title} pickup")
    expect(refund["detail"]).to start_with("Cancelled by Current Guam: points returned")
    expect(refund["notice"]).to eq("Current Guam cancelled your #{towel.title} pickup. 40 points are back.")
    expect(cancelled_spend["detail"]).to start_with("Cancelled by Current Guam")
    expect(kept_spend["title"]).to eq("#{towel.title} pickup #{kept.confirmation_code}")
    expect(kept_spend["detail"]).to eq("Visit #{kept.pickup_date.strftime('%a, %b %-d')}, 10 AM – 12 PM at #{store.name}")
    # Slice R4: the booked store visit, with the store's address.
    expect(kept_spend["visit"]).to eq("store_name" => store.name, "address" => store.address,
                                      "date" => kept.pickup_date.iso8601, "window_label" => "10 AM – 12 PM",
                                      "status" => "pending_pickup")
    expect(refund["visit"]).to be_nil
    expect(kept_spend["notice"]).to be_nil
    expect(scan["title"]).to start_with("Scanned a ")
    expect(scan["notice"]).to be_nil

    # Never the staff note or the staff member's name.
    expect(response.body).not_to include("Synthetic Staff")
    expect(response.body).not_to include("said hi")
    expect(rows.first.keys).to contain_exactly("id", "kind", "points", "title", "detail", "notice", "visit", "created_at")
  end

  it "says when a pickup was missed, expired or cancelled by the member" do
    visit_rules!(missed_policy: "refund")
    grant_points!(member, 200)
    missed = book(member)
    RewardRedemptionRefund.expire!(redemption: missed, now: missed.expires_at + 1.minute)
    mine = book(member)
    RewardRedemptionRefund.cancel!(redemption: mine, source: "consumer")

    history
    rows = response.parsed_body["history"]
    expect(rows[0]["detail"]).to start_with("You cancelled: points returned")
    expect(rows[0]["notice"]).to be_nil
    expired_refund = rows.find { |r| r["kind"] == "redemption_refund" && r["detail"].start_with?("Not picked up") }
    expect(expired_refund["notice"]).to eq("Your #{towel.title} pickup expired. 40 points are back.")
  end

  it "pages with a cursor and refuses a malformed one" do
    grant_points!(member, 10)
    stub_const("MemberRewardsHistory::PER_PAGE", 2)
    3.times { adjust(member, 1, reason: "goodwill") }

    history
    first = response.parsed_body
    expect(first["history"].size).to eq(2)
    expect(first["history_next"]).to be_present

    history({ before: first["history_next"] })
    second = response.parsed_body
    expect(second["history"].size).to eq(2)
    expect(second["history"].pluck("id") & first["history"].pluck("id")).to be_empty
    expect(second["history_next"]).to be_nil

    %w[abc 0 -1 99999999999999999999 1.5].each do |bad|
      history({ before: bad })
      expect(response).to have_http_status(:unprocessable_content), "cursor #{bad}: #{response.status}"
      expect(response.parsed_body["code"]).to eq("invalid_cursor")
    end
  end

  it "never reaches another member's rows, even with their cursor" do
    grant_points!(member, 10)
    grant_points!(other, 20)
    grant_points!(other, 30)
    others = RewardLedgerEntry.where(consumer_account_id: other.id).order(:id).pluck(:id)

    history({ before: (others.last + 1).to_s })
    rows = response.parsed_body["history"]
    expect(rows.pluck("points")).to eq([ 10 ])
    expect(rows.pluck("id") & others).to be_empty

    history({ before: others.first.to_s })
    expect(response.parsed_body["history"].pluck("id") & others).to be_empty
  end

  it "shows a missed visit whose points are held (the optional hold rule), with its store and window" do
    visit_rules!(missed_policy: "hold")
    grant_points!(member, 100)
    missed = book(member)
    RewardPickupDesk.no_show!(redemption: missed, staff_user: staff, action_key: "spec-history-held", override_window: true)

    history
    row = response.parsed_body["history"].find { |r| r["kind"] == "redemption" }
    expect(row["detail"]).to eq("Visit missed at #{store.name}. Your points are held: ask the store to book a new time")
    expect(row["visit"]).to include("status" => "missed", "address" => store.address, "window_label" => "10 AM – 12 PM")
    expect(response.parsed_body["history"].pluck("kind")).not_to include("redemption_refund")
  end

  it "words picked-up and missed pickups and drawing entries" do
    visit_rules!(missed_policy: "refund")
    grant_points!(member, 200)
    collected = book(member)
    RewardPickupDesk.fulfill!(redemption: collected, staff_user: staff, action_key: "spec-history-fulfil", id_checked: true)
    missed = book(member)
    RewardPickupDesk.no_show!(redemption: missed, staff_user: staff, action_key: "spec-history-noshow", override_window: true)
    RewardRedemptionCreator.call(account: member, item_ref: drawing.slug, entries: 3)

    history
    rows = response.parsed_body["history"]
    expect(rows[0]).to include("title" => "3 entries in the #{drawing.title} drawing", "points" => -15, "notice" => nil)
    no_show_refund = rows.find { |r| r["kind"] == "redemption_refund" }
    expect(no_show_refund["detail"]).to start_with("Missed: points returned")
    expect(no_show_refund["notice"]).to eq("You missed your #{towel.title} pickup. 40 points are back.")
    picked = rows.find { |r| r["title"] == "#{towel.title} pickup #{collected.confirmation_code}" }
    expect(picked["detail"]).to start_with("Picked up ")
    expect(picked["detail"]).to end_with(" at #{store.name}")
    expect(response.body).not_to include(staff.full_name)
  end

  it "needs a member token, and a paused or closed member gets the auth error" do
    history(as: json_headers)
    expect(response).to have_http_status(:unauthorized)
    expect(response.headers["Cache-Control"]).to include("no-store")

    token = member_access_token(member)
    AdminMemberActions.suspend!(account: member, staff_user: staff, reason: "Synthetic pause", cancel_pickups: false)
    history(as: json_headers(bearer(token)))
    expect(response).to have_http_status(:unauthorized)

    # Unpausing stamps reopened_at, which only this member's /me carries (the app says so once).
    expect(member.reload.reopened_at).to be_nil
    AdminMemberActions.unsuspend!(account: member, staff_user: staff)
    get "/api/v1/rewards/me", headers: json_headers(bearer(member_access_token(member)))
    expect(response.parsed_body.dig("consumer", "reopened_at")).to eq(member.reload.reopened_at.iso8601(6))
    get "/api/v1/rewards/me", headers: json_headers(bearer(member_access_token(other)))
    expect(response.parsed_body.dig("consumer", "reopened_at")).to be_nil

    # Closing the account clears the stamp with the rest of what it held.
    ConsumerAccountClosure.call(account: member)
    expect(member.reload).to have_attributes(status: "closed", reopened_at: nil)

    closing = other
    other_token = member_access_token(closing)
    ConsumerAccountClosure.call(account: closing)
    history(as: json_headers(bearer(other_token)))
    expect(response).to have_http_status(:unauthorized)
  end
end
