require "rails_helper"

# Slice R5: who got what. The item list's counts, the Pickups list's filters, paging and masked CSV
# export, the warehouse's "To send to stores" pick list with its "Sent to store" mark, the desk's
# photo and sent badge, and the pickup stores' counts, made-up slugs and Hide-not-Delete rule.
# Synthetic stores, items and members only.
RSpec.describe "Admin Rewards: who got what", type: :request do
  let!(:store_a) { shop_store!(slug: "spec-wgw-store-a") }
  let!(:store_b) { shop_store!(slug: "spec-wgw-store-b") }
  let!(:hat) { shop_item!(slug: "spec-wgw-hat", points: 10, stock: 20) }
  let!(:tee) { shop_item!(slug: "spec-wgw-tee", points: 10, stock: 20, sizes_json: %w[S M L], image_path: "merch/spec-tee.webp") }
  let!(:drawing) { shop_item!(slug: "spec-wgw-drawing", kind: "raffle", points: 5, stock: 1, draw_at: 10.days.from_now) }

  let!(:owner) { staff_with_roles!("owner") }
  let!(:marketer) { staff_with_roles!("current-guam-marketing") }
  let!(:viewer) { staff_with_roles!("read-only") }
  let!(:clerk_a) { staff_with_roles!([ "pickup-staff", { store: store_a } ]) }
  let!(:desk_all) { staff_with_roles!("pickup-staff") }

  before { configure_test_clerk_jwks! }

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")

  def member!(suffix)
    create_active_member!(demo_phone(suffix)).tap { |m| grant_points!(m, 100) }
  end

  def book!(member, item: hat, store: store_a, size: nil, date: next_pickup_date(store))
    RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: date.iso8601, pickup_window: "mid", size: size).redemption
  end

  def collect!(redemption)
    redemption.update_columns(status: "fulfilled", id_checked_at: Time.current, id_checked_by_staff_user_id: owner.id)
  end

  def guam_today = Time.current.in_time_zone("Pacific/Guam").to_date

  describe "item list counts" do
    it "shows redeemed, waiting and drawing entries from one grouped query" do
      one = member!(61)
      two = member!(62)
      book!(one)
      collect!(book!(two))
      cancelled = book!(two)
      RewardRedemptionRefund.cancel!(redemption: cancelled, source: "staff", staff_user: owner)
      RewardRedemptionCreator.call(account: one, item_ref: drawing.slug, entries: 3)
      RewardRedemptionCreator.call(account: two, item_ref: drawing.slug, entries: 2)

      queries = capture_queries(matching: /FROM "reward_redemptions"/) { get "/api/v1/admin/reward_items", headers: h(marketer) }
      expect(response).to have_http_status(:ok)
      expect(queries.size).to eq(1)
      by_slug = response.parsed_body["reward_items"].index_by { |i| i["slug"] }
      expect(by_slug["spec-wgw-hat"]["activity"]).to eq("redeemed" => 2, "waiting" => 1, "picked_up" => 1, "entries" => 0, "entrants" => 0)
      expect(by_slug["spec-wgw-drawing"]["activity"]).to include("entries" => 5, "entrants" => 2, "redeemed" => 0)
      expect(by_slug["spec-wgw-drawing"]["draw_at"]).to be_present
      expect(by_slug["spec-wgw-tee"]["activity"]).to include("redeemed" => 0, "waiting" => 0)

      # More items with orders: still one query over reward_redemptions.
      cap = shop_item!(slug: "spec-wgw-cap", points: 10, stock: 5)
      book!(one, item: cap)
      count = count_queries(matching: /FROM "reward_redemptions"/) { get "/api/v1/admin/reward_items", headers: h(marketer) }
      expect(count).to eq(1)
    end
  end

  describe "Pickups list filters" do
    let!(:alice) { member!(63) }
    let!(:bob) { member!(64) }
    let!(:a_hat) { book!(alice) }
    let!(:a_tee) { book!(alice, item: tee, store: store_b, size: "M") }
    let!(:b_hat) { book!(bob).tap { |r| collect!(r) } }

    def ids(user: viewer, **params)
      get "/api/v1/admin/reward_redemptions", params: params, headers: h(user)
      expect(response).to have_http_status(:ok), response.body
      response.parsed_body["reward_redemptions"].map { |r| r["id"] }
    end

    it "filters by item, store, status, code and an exact member code" do
      expect(ids(item_id: hat.id)).to contain_exactly(a_hat.id, b_hat.id)
      expect(ids(store_id: store_b.id)).to eq([ a_tee.id ])
      expect(ids(status: "fulfilled")).to eq([ b_hat.id ])
      expect(ids(q: a_tee.confirmation_code.delete_prefix("CG-").downcase)).to eq([ a_tee.id ])
      expect(ids(member: alice.public_reference.downcase)).to contain_exactly(a_hat.id, a_tee.id)
      expect(ids(member: "CGR-ZZZZZZZZZZ")).to eq([])
      expect(ids(item_id: hat.id, member: bob.public_reference)).to eq([ b_hat.id ])
    end

    it "filters by booked dates in Guam time" do
      a_hat.update_columns(created_at: Time.find_zone("Pacific/Guam").local(2026, 12, 1, 0, 30))
      a_tee.update_columns(created_at: Time.find_zone("Pacific/Guam").local(2026, 12, 2, 23, 50))
      b_hat.update_columns(created_at: Time.find_zone("Pacific/Guam").local(2026, 12, 3, 9))
      expect(ids(from: "2026-12-01", to: "2026-12-02")).to contain_exactly(a_hat.id, a_tee.id)
      expect(ids(from: "2026-12-02")).to contain_exactly(a_tee.id, b_hat.id)
      expect(ids(to: "2026-12-01")).to eq([ a_hat.id ])
    end

    it "counts every status for the chips under the other filters" do
      get "/api/v1/admin/reward_redemptions", params: { item_id: hat.id, status: "pending_pickup" }, headers: h(viewer)
      body = response.parsed_body
      expect(body["status_counts"]).to include("pending_pickup" => 1, "fulfilled" => 1, "cancelled" => 0, "no_show" => 0)
      expect(body["filter_stores"].map { |s| s["id"] }).to include(store_a.id, store_b.id)
      expect(body["filter_items"].map { |i| i["id"] }).to include(hat.id, tee.id, drawing.id)
      row = body["reward_redemptions"].first
      expect(row["member_reference"]).to match(/\ACGR-•••••[A-Z0-9]{3}\z/)
      expect(row.to_s).not_to include(alice.public_reference)
      expect(row["item"]["image"]).to include("alt" => hat.title)
    end

    it "pages newest first by cursor, never repeating a row" do
      stub_const("RewardRedemptionSearch::PER_PAGE", 2)
      get "/api/v1/admin/reward_redemptions", headers: h(viewer)
      first = response.parsed_body
      expect(first["reward_redemptions"].map { |r| r["id"] }).to eq([ b_hat.id, a_tee.id ])
      expect(first["next_cursor"]).to be_present

      get "/api/v1/admin/reward_redemptions", params: { cursor: first["next_cursor"] }, headers: h(viewer)
      second = response.parsed_body
      expect(second["reward_redemptions"].map { |r| r["id"] }).to eq([ a_hat.id ])
      expect(second["next_cursor"]).to be_nil
      expect(second).not_to have_key("filter_items")
      expect(second).not_to have_key("status_counts")
    end

    it "logs a member-code search without the code, shares the desk's budget, and is never cached" do
      get "/api/v1/admin/reward_redemptions", params: { member: alice.public_reference }, headers: h(viewer)
      expect(response).to have_http_status(:ok)
      expect(response.headers["Cache-Control"]).to include("no-store")
      log = AuditLog.find_by!(action: "reward_redemption.member_lookup")
      expect(log.actor_staff_user_id).to eq(viewer.id)
      expect(log.metadata_json).to eq("by_member_code" => true)
      expect(log.metadata_json.to_s).not_to include(alice.public_reference)

      # Every page of a member-code search is a lookup too: logged and counted.
      stub_const("RewardRedemptionSearch::PER_PAGE", 1)
      get "/api/v1/admin/reward_redemptions", params: { member: alice.public_reference, status: "" }, headers: h(viewer)
      cursor = response.parsed_body["next_cursor"]
      expect(cursor).to be_present
      expect { get "/api/v1/admin/reward_redemptions", params: { member: alice.public_reference, status: "", cursor: cursor }, headers: h(viewer) }
        .to change { AuditLog.where(action: "reward_redemption.member_lookup").count }.by(1)
      expect(response).to have_http_status(:ok)
      expect(AuditLog.where(action: "reward_redemption.member_lookup").count).to eq(3)

      # Desk lookups and list searches share one budget: 30 per staff member per 10 minutes.
      27.times do
        AuditLog.record!(actor: viewer, action: "pickup_desk.member_lookup", target_type: "PickupStore", target_id: store_a.id,
                         metadata: { method: "phone", has_pending_pickup: false })
      end
      get "/api/v1/admin/reward_redemptions", params: { member: alice.public_reference }, headers: h(viewer)
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["message"]).to start_with("Too many member lookups")
      get "/api/v1/admin/reward_redemptions/export.csv", params: { member: alice.public_reference }, headers: h(viewer)
      expect(response).to have_http_status(:too_many_requests)
      # Searching without a member code still works.
      get "/api/v1/admin/reward_redemptions", params: { item_id: hat.id }, headers: h(viewer)
      expect(response).to have_http_status(:ok)
      expect(response.headers["Cache-Control"]).to include("no-store")
    end

    it "refuses a forged, shared or re-filtered page cursor" do
      stub_const("RewardRedemptionSearch::PER_PAGE", 1)
      get "/api/v1/admin/reward_redemptions", params: { status: "" }, headers: h(viewer)
      cursor = response.parsed_body["next_cursor"]
      expect(cursor).to be_present

      stale = "That page link is out of date. Start again from the first page."
      forged = Base64.urlsafe_encode64("#{Time.current.utc.iso8601(6)}|999999", padding: false)
      [
        [ viewer, { status: "", cursor: forged } ],                        # unsigned (the old format)
        [ viewer, { status: "", cursor: "#{cursor}x" } ],                  # tampered
        [ marketer, { status: "", cursor: cursor } ],                      # another staff member's
        [ viewer, { status: "", item_id: hat.id, cursor: cursor } ],       # other filters
        [ viewer, { status: "", member: bob.public_reference, cursor: cursor } ]
      ].each do |user, params|
        get "/api/v1/admin/reward_redemptions", params: params, headers: h(user)
        expect(response).to have_http_status(:unprocessable_content), params.inspect
        expect(response.parsed_body["message"]).to eq(stale)
      end
      # A refused member-code page is still counted (the lookup was asked for).
      expect(AuditLog.where(action: "reward_redemption.member_lookup").count).to eq(1)

      get "/api/v1/admin/reward_redemptions", params: { status: "", cursor: cursor }, headers: h(viewer)
      expect(response).to have_http_status(:ok)
    end

    it "answers a filter it can't read in plain words" do
      get "/api/v1/admin/reward_redemptions", params: { member: demo_phone(0) }, headers: h(viewer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Type the whole member code, like CGR-AB12CD34EF.")

      get "/api/v1/admin/reward_redemptions", params: { from: "12/01/2026" }, headers: h(viewer)
      expect(response.parsed_body["message"]).to eq("Use a date like 2026-12-31.")

      get "/api/v1/admin/reward_redemptions", params: { from: "2026-12-05", to: "2026-12-01" }, headers: h(viewer)
      expect(response.parsed_body["message"]).to eq("The end date is before the start date.")

      get "/api/v1/admin/reward_redemptions", params: { cursor: "not-a-cursor" }, headers: h(viewer)
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "is 403 without current.redemptions" do
      get "/api/v1/admin/reward_redemptions", headers: h(clerk_a)
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "CSV export" do
    it "downloads masked rows only, neutralizes formulas, and writes one activity log entry" do
      member = member!(65)
      formula = shop_item!(slug: "spec-wgw-formula", points: 10, stock: 5, title: "=HYPERLINK(\"x\")")
      book!(member, item: formula)
      spaced = shop_item!(slug: "spec-wgw-spaced", points: 10, stock: 5, title: "Spaced")
      spaced.update_columns(title: "  +SUM(1)")
      book!(member, item: spaced)
      book!(member, item: tee, size: "L")

      get "/api/v1/admin/reward_redemptions/export.csv", params: { store_id: store_a.id, member: member.public_reference },
                                                        headers: h(viewer)
      expect(response).to have_http_status(:ok)
      expect(response.media_type).to eq("text/csv")
      expect(response.headers["Content-Disposition"]).to include("attachment", "rewards-pickups-")
      expect(response.headers["Cache-Control"]).to include("no-store")
      body = response.body.delete_prefix("﻿")
      lines = body.split("\r\n")
      expect(lines.size).to eq(4)
      expect(lines.first).to start_with("\"Pickup code\",\"Member code (masked)\"")
      expect(body).to include("\"'=HYPERLINK(\"\"x\"\")\"")
      expect(body).to include("\"'+SUM(1)\"")
      # Leading spaces or line breaks before a formula sign, and a leading tab or line break.
      cell = ->(text) { Api::V1::Admin::RewardRedemptionsController.new.send(:csv_cell, text) }
      expect([ "  =1+1", "\n=1", " @SUM", "\tx", "\rx", "-3" ].map(&cell))
        .to eq([ "\"'  =1+1\"", "\"'\n=1\"", "\"' @SUM\"", "\"'\tx\"", "\"'\rx\"", "\"'-3\"" ])
      expect(cell.call("Synthetic Hat \"Red\"")).to eq("\"Synthetic Hat \"\"Red\"\"\"")
      expect(response.body.bytes.first(3)).to eq([ 0xEF, 0xBB, 0xBF ])
      expect(body).to include("CGR-•••••#{member.public_reference[-3..]}")
      expect(body).not_to include(member.public_reference)
      expect(body).not_to include(member.phone_e164)
      expect(body).not_to include(member.phone_e164.delete_prefix("+1"))
      expect(body).not_to match(/@/)
      expect(body).to include("Waiting for pickup")

      log = AuditLog.find_by!(action: "reward_redemption.exported")
      expect(log.actor_staff_user_id).to eq(viewer.id)
      expect(log.metadata_json).to eq("row_count" => 3, "filters" => { "store_id" => store_a.id, "by_member_code" => true,
                                                                        "by_confirmation_code" => false })
      expect(log.metadata_json.to_s).not_to include(member.public_reference)
    end

    it "counts every member-code export against the lookup budget, even empty or too big ones" do
      stub_const("Api::V1::Admin::RewardRedemptionsController::EXPORT_LIMIT", 0)
      member = member!(71)
      book!(member)
      unknown = "CGR-ZZZZZZZZZZ"
      30.times do |i|
        get "/api/v1/admin/reward_redemptions/export.csv", params: { member: i.even? ? member.public_reference : unknown },
                                                          headers: h(viewer)
        expect(response.status).to be_in([ 200, 422 ])
      end
      expect(AuditLog.where(action: "reward_redemption.member_lookup").count).to eq(30)
      expect(AuditLog.where(action: "reward_redemption.member_lookup").pluck(:metadata_json).uniq).to eq([ { "by_member_code" => true } ])
      get "/api/v1/admin/reward_redemptions/export.csv", params: { member: member.public_reference }, headers: h(viewer)
      expect(response).to have_http_status(:too_many_requests)
    end

    it "refuses an export that's too big, plainly, and logs nothing" do
      stub_const("Api::V1::Admin::RewardRedemptionsController::EXPORT_LIMIT", 1)
      member = member!(66)
      2.times { book!(member) }
      get "/api/v1/admin/reward_redemptions/export.csv", headers: h(viewer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to start_with("That's more than 1 rows at once.")
      expect(AuditLog.where(action: "reward_redemption.exported")).to be_empty
    end

    it "is 403 without current.redemptions" do
      get "/api/v1/admin/reward_redemptions/export.csv", headers: h(clerk_a)
      expect(response).to have_http_status(:forbidden)
      expect(AuditLog.where(action: "reward_redemption.exported")).to be_empty
    end
  end

  describe "pick list and Sent to store" do
    let(:day) { next_pickup_date(store_a) }
    let!(:m1) { member!(67) }
    let!(:m2) { member!(68) }
    let!(:hat_a1) { book!(m1, date: day) }
    let!(:hat_a2) { book!(m2, date: day) }
    let!(:tee_a) { book!(m1, item: tee, size: "M", date: day) }
    let!(:tee_b) { book!(m2, item: tee, store: store_b, size: "S", date: day) }
    let!(:collected) { book!(m2, date: day).tap { |r| collect!(r) } }

    def pick_list(user, **params)
      get "/api/v1/admin/reward_pick_list", params: { from: day.iso8601 }.merge(params), headers: h(user)
    end

    def mark(user, store, ids, sent: true)
      post "/api/v1/admin/reward_pick_list/sent", params: { store_id: store.id, redemption_ids: ids, sent: sent }.to_json,
                                                  headers: h(user)
    end

    it "groups waiting pickups by store, then item and size, in one grouped query" do
      queries = capture_queries(matching: /FROM "reward_redemptions"/) { pick_list(marketer) }
      expect(response).to have_http_status(:ok), response.body
      expect(queries.size).to eq(1)
      body = response.parsed_body
      expect(body).to include("from" => day.iso8601, "to" => day.iso8601, "can_mark_sent" => true)
      expect(response.headers["Cache-Control"]).to include("no-store")
      stores = body["stores"].index_by { |s| s.dig("store", "id") }
      expect(stores.keys).to contain_exactly(store_a.id, store_b.id)
      a_lines = stores[store_a.id]["lines"].map { |l| [ l.dig("item", "title"), l["size"], l["count"] ] }
      expect(a_lines).to eq([ [ hat.title, nil, 2 ], [ tee.title, "M", 1 ] ])
      expect(stores[store_a.id]).to include("total" => 3, "sent" => 0)
      expect(stores[store_a.id]["lines"].first["waiting_ids"]).to eq([ hat_a1.id, hat_a2.id ])
      expect(stores[store_a.id]["lines"].first["pickup_dates"]).to eq([ day.iso8601 ])
      expect(stores[store_a.id]["lines"].last.dig("item", "image", "path")).to eq("merch/spec-tee.webp")
      expect(body.to_s).not_to include("CGR-")

      pick_list(marketer, from: (day + 1).iso8601)
      expect(response.parsed_body["stores"]).to eq([])
    end

    it "shows store-scoped desk staff their own store only, read-only" do
      pick_list(clerk_a)
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body["stores"].map { |s| s.dig("store", "id") }).to eq([ store_a.id ])
      expect(body["store_choices"].map { |s| s["id"] }).to eq([ store_a.id ])
      expect(body["can_mark_sent"]).to be(false)

      pick_list(clerk_a, store_id: store_b.id)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("wrong_store")
      expect(response.body).not_to include(store_b.name)

      mark(clerk_a, store_a, [ hat_a1.id ])
      expect(response).to have_http_status(:forbidden)
      expect(hat_a1.reload.dispatched_at).to be_nil
    end

    it "is 403 for staff with neither Rewards manage nor the pickup desk" do
      pick_list(viewer)
      expect(response).to have_http_status(:forbidden)
      mark(viewer, store_a, [ hat_a1.id ])
      expect(response).to have_http_status(:forbidden)
    end

    it "marks a line sent, keeps the first date, undoes it, and logs each change" do
      mark(marketer, store_a, [ hat_a1.id, hat_a2.id, tee_b.id, collected.id ])
      expect(response).to have_http_status(:ok), response.body
      expect(response.parsed_body).to eq("changed" => 2, "sent" => true)
      expect(hat_a1.reload).to have_attributes(dispatched_by_id: marketer.id, status: "pending_pickup")
      expect(hat_a1.dispatched_at).to be_present
      # Another store's pickup and a collected one are left alone.
      expect(tee_b.reload.dispatched_at).to be_nil
      expect(collected.reload.dispatched_at).to be_nil

      first_sent = hat_a1.dispatched_at
      travel 1.hour do
        mark(owner, store_a, [ hat_a1.id ])
        expect(response.parsed_body["changed"]).to eq(0)
      end
      expect(hat_a1.reload.dispatched_at).to eq(first_sent)

      pick_list(marketer)
      line = response.parsed_body["stores"].find { |s| s.dig("store", "id") == store_a.id }["lines"].first
      expect(line).to include("sent_count" => 2, "waiting_count" => 0, "waiting_ids" => [], "sent_ids" => [ hat_a1.id, hat_a2.id ])
      expect(line["last_sent_at"]).to be_present

      mark(marketer, store_a, [ hat_a2.id ], sent: false)
      expect(response.parsed_body).to eq("changed" => 1, "sent" => false)
      expect(hat_a2.reload).to have_attributes(dispatched_at: nil, dispatched_by_id: nil)

      logs = AuditLog.where(action: %w[reward_redemption.dispatched reward_redemption.dispatch_undone]).order(:id)
      expect(logs.map(&:action)).to eq(%w[reward_redemption.dispatched reward_redemption.dispatch_undone])
      expect(logs.first.metadata_json).to eq("pickup_store_id" => store_a.id, "pickup_count" => 2)
    end

    it "lets all-store desk staff mark lines, and refuses a request with nothing to mark" do
      mark(desk_all, store_b, [ tee_b.id ])
      expect(response.parsed_body["changed"]).to eq(1)

      mark(desk_all, store_b, [])
      expect(response).to have_http_status(:unprocessable_content)
      post "/api/v1/admin/reward_pick_list/sent", params: { store_id: store_b.id, redemption_ids: [ tee_b.id ], sent: "yes" }.to_json,
                                                  headers: h(desk_all)
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "refuses more pickups than one request may mark, in plain words" do
      stub_const("Api::V1::Admin::RewardPickListController::MAX_IDS", 1)
      mark(marketer, store_a, [ hat_a1.id, hat_a2.id ])
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "too_many_pickups",
                                              "message" => "That's more than 1 pickups at once. Mark them a few lines at a time.")
      expect(hat_a1.reload.dispatched_at).to be_nil
    end

    it "never lists more than 31 days, whoever asks (the digest too)" do
      expect { RewardPickList.call(from: day, to: day + 31) }.to raise_error(ArgumentError)
      expect { RewardPickList.call(from: day, to: day - 1) }.to raise_error(ArgumentError)
      expect(RewardPickList.call(from: day, to: day + 30).size).to eq(2)
    end

    it "refuses a range it can't use" do
      pick_list(marketer, to: (day - 1).iso8601)
      expect(response.parsed_body["message"]).to eq("The end date is before the start date.")
      pick_list(marketer, to: (day + 40).iso8601)
      expect(response.parsed_body["message"]).to eq("Pick at most 31 days at a time.")
      pick_list(marketer, from: "soon")
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "shows the desk the photo and the sent date, and never shows members the mark" do
      mark(marketer, store_a, [ hat_a1.id ])
      get "/api/v1/admin/pickup_desk", params: { store_id: store_a.id }, headers: h(clerk_a)
      pending = response.parsed_body["pending"].index_by { |p| p["id"] }
      expect(pending[hat_a1.id]["dispatched_at"]).to be_present
      expect(pending[hat_a2.id]["dispatched_at"]).to be_nil
      expect(pending[tee_a.id]["item_image"]).to include("path" => "merch/spec-tee.webp", "alt" => tee.title)

      expect(RewardShopPayload.consumer_redemption(hat_a1.reload).keys).not_to include(:dispatched_at, :dispatched_by_id)
    end
  end

  describe "pickup stores" do
    it "counts waiting pickups and counter staff per store, with a fixed number of queries" do
      book!(member!(69))
      staff_with_roles!([ "pickup-staff", { store: store_a } ], deactivated: true)
      shop_store!(slug: "spec-wgw-store-c")

      get "/api/v1/admin/pickup_stores", headers: h(marketer) # warm the sign-in lookups
      queries = capture_queries { get "/api/v1/admin/pickup_stores", headers: h(marketer) }
      expect(response).to have_http_status(:ok)
      stores = response.parsed_body["pickup_stores"].index_by { |s| s["slug"] }
      expect(stores["spec-wgw-store-a"]).to include("waiting_pickups" => 1, "staff_count" => 1, "in_use" => true)
      expect(stores["spec-wgw-store-b"]).to include("waiting_pickups" => 0, "staff_count" => 0, "in_use" => false)

      shop_store!(slug: "spec-wgw-store-d")
      more = count_queries { get "/api/v1/admin/pickup_stores", headers: h(marketer) }
      expect(more).to eq(queries.size)
    end

    it "makes the web address from the name and keeps it on a rename" do
      post "/api/v1/admin/pickup_stores", params: { pickup_store: { name: "Hågat Corner Store", village: "Agat",
                                                                    pickup_weekdays: [ 1, 2 ] } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:created), response.body
      first = response.parsed_body["pickup_store"]
      expect(first["slug"]).to eq("hagat-corner-store")

      post "/api/v1/admin/pickup_stores", params: { pickup_store: { name: "Hågat Corner Store", village: "Agat",
                                                                    pickup_weekdays: [ 1 ] } }.to_json, headers: h(marketer)
      expect(response.parsed_body.dig("pickup_store", "slug")).to eq("hagat-corner-store-2")

      patch "/api/v1/admin/pickup_stores/#{first['id']}", params: { pickup_store: { name: "Agat Corner" } }.to_json, headers: h(marketer)
      expect(response.parsed_body.dig("pickup_store", "slug")).to eq("hagat-corner-store")
    end

    it "never asks staff about the web address: symbols-only names get store-1, a blank name is about the name" do
      post "/api/v1/admin/pickup_stores", params: { pickup_store: { name: "  ★ ★  ", village: "Agat", pickup_weekdays: [ 1 ] } }.to_json,
                                          headers: h(marketer)
      expect(response).to have_http_status(:created), response.body
      expect(response.parsed_body["pickup_store"]).to include("slug" => "store-1", "name" => "★ ★")

      post "/api/v1/admin/pickup_stores", params: { pickup_store: { name: "   ", village: "Agat", pickup_weekdays: [ 1 ] } }.to_json,
                                          headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Name can't be blank")
      expect(response.parsed_body["details"].keys).to eq([ "name" ])
    end

    it "keeps a clash with a typed web address on that field, in plain words" do
      post "/api/v1/admin/pickup_stores", params: { pickup_store: { slug: store_a.slug, name: "Another Store", village: "Agat",
                                                                    pickup_weekdays: [ 1 ] } }.to_json, headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Web address is already used by another store")
      expect(response.parsed_body["details"].keys).to eq([ "slug" ])

      # Two saves racing past the check: the database's refusal says the same, on the same field.
      allow_any_instance_of(PickupStore).to receive(:save!).and_raise(ActiveRecord::RecordNotUnique)
      post "/api/v1/admin/pickup_stores", params: { pickup_store: { slug: "spec-wgw-free", name: "Another Store", village: "Agat",
                                                                    pickup_weekdays: [ 1 ] } }.to_json, headers: h(marketer)
      expect(response.parsed_body).to include("message" => "Another store already uses that web address. Pick a different one.")
      expect(response.parsed_body["details"].keys).to eq([ "slug" ])
      post "/api/v1/admin/pickup_stores", params: { pickup_store: { name: "Another Store", village: "Agat",
                                                                    pickup_weekdays: [ 1 ] } }.to_json, headers: h(marketer)
      expect(response.parsed_body["details"].keys).to eq([ "name" ])
    end

    it "refuses to delete a store in use with a plain message, and hiding it works" do
      book!(member!(70), store: store_b)
      delete "/api/v1/admin/pickup_stores/#{store_b.id}", headers: h(marketer)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include(
        "code" => "pickup_store_in_use",
        "message" => "This store has pickups or counter staff, so it can't be deleted. Hide it instead: members stop seeing it, and its history stays."
      )
      expect(PickupStore.exists?(store_b.id)).to be(true)

      delete "/api/v1/admin/pickup_stores/#{store_a.id}", headers: h(marketer)
      expect(response.parsed_body["code"]).to eq("pickup_store_in_use") # clerk_a works there

      patch "/api/v1/admin/pickup_stores/#{store_b.id}", params: { pickup_store: { active: false } }.to_json, headers: h(marketer)
      expect(response.parsed_body.dig("pickup_store", "active")).to be(false)
    end
  end
end
