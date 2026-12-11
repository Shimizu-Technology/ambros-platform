require "rails_helper"

# Slice M5: a member's own points history in the Current Guam app.
RSpec.describe "GET /api/v1/rewards/history", type: :request do
  let!(:store) { shop_store!(slug: "spec-history-store") }
  let!(:towel) { shop_item!(slug: "spec-history-towel", points: 40, stock: 5) }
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
    expect(kept_spend["detail"]).to start_with("Waiting at #{store.name}. Held until ")
    expect(kept_spend["notice"]).to be_nil
    expect(scan["title"]).to start_with("Scanned a ")
    expect(scan["notice"]).to be_nil

    # Never the staff note or the staff member's name.
    expect(response.body).not_to include("Synthetic Staff")
    expect(response.body).not_to include("said hi")
    expect(rows.first.keys).to contain_exactly("id", "kind", "points", "title", "detail", "notice", "created_at")
  end

  it "says when a pickup was missed, expired or cancelled by the member" do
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

    history({ before: "abc" })
    expect(response).to have_http_status(:unprocessable_content)
    expect(response.parsed_body["code"]).to eq("invalid_cursor")
  end

  it "needs a member token, and a paused or closed member gets the auth error" do
    history(as: json_headers)
    expect(response).to have_http_status(:unauthorized)

    token = member_access_token(member)
    AdminMemberActions.suspend!(account: member, staff_user: staff, reason: "Synthetic pause", cancel_pickups: false)
    history(as: json_headers(bearer(token)))
    expect(response.status).to be_in([ 401, 403 ])

    closing = other
    other_token = member_access_token(closing)
    ConsumerAccountClosure.call(account: closing)
    history(as: json_headers(bearer(other_token)))
    expect(response).to have_http_status(:unauthorized)
  end
end
