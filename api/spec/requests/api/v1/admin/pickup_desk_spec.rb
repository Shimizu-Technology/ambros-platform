require "rails_helper"

# p2.07: the Rewards pickup desk. `pickup.fulfill` (manage) is store-scoped: Pickup staff work their
# own store only, an Owner picks any store. Lookups return the code, item and size, store and
# window, and a masked member reference, never a phone, email or date of birth. Hand-over needs the
# 21+ ID check; no-show refunds the points; both are idempotent per device key.
#
# These examples run under the "refund" rule for missed visits (StoreVisitRules), where a no-show
# and the expiry refund at once. The default "hold" rule, the visit list and rebooking are in
# pickup_desk_visits_spec.rb.
RSpec.describe "Admin pickup desk", type: :request do
  let!(:store_a) { shop_store!(slug: "spec-desk-store-a") }
  let!(:store_b) { shop_store!(slug: "spec-desk-store-b") }
  let!(:item) { shop_item!(slug: "spec-desk-hat", points: 30, stock: 4, sizes_json: %w[S M L]) }
  let!(:owner) { staff_with_roles!("owner") }
  let!(:clerk_a) { staff_with_roles!([ "pickup-staff", { store: store_a } ]).tap { |u| u.update!(full_name: "Sam Example") } }
  let!(:clerk_b) { staff_with_roles!([ "pickup-staff", { store: store_b } ]) }

  before do
    configure_test_clerk_jwks!
    visit_rules!(missed_policy: "refund")
  end

  def h(user) = staff_headers(user).merge("Content-Type" => "application/json")

  # A member's pickup at a store. `booked_at` in the past puts the pickup window in the past too.
  def pickup!(store:, suffix:, booked_at: Time.current, member: nil, size: "M")
    member ||= create_active_member!(demo_phone(suffix))
    grant_points!(member, 100) if RewardLedgerEntry.balance_for(member.id) < item.points_cost
    RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store, from: booked_at).iso8601,
                                 pickup_window: "mid", size: size, now: booked_at).redemption
  end

  def key(label = SecureRandom.hex(6)) = "desk-key-#{label}"

  # A reserved demo number as staff would type it: "671 555 01xx" (built at runtime, never committed).
  def typed_phone(suffix) = demo_phone(suffix).delete_prefix("+1").sub(/\A(\d{3})(\d{3})(\d{4})\z/, '\\1 \\2 \\3')

  def fulfill(redemption, user, idempotency_key: key, id_checked: true)
    post "/api/v1/admin/pickup_desk/pickups/#{redemption.id}/fulfill",
         params: { idempotency_key: idempotency_key, id_checked: id_checked }.to_json, headers: h(user)
  end

  def no_show(redemption, user, idempotency_key: key, override_window: false)
    post "/api/v1/admin/pickup_desk/pickups/#{redemption.id}/no_show",
         params: { idempotency_key: idempotency_key, override_window: override_window }.to_json, headers: h(user)
  end

  def lookup(user, **body)
    post "/api/v1/admin/pickup_desk/lookup", params: body.to_json, headers: h(user)
  end

  DESK_KEYS = %w[
    id confirmation_code status member_reference item_title prize item_image dispatched_at selected_size pickup_store pickup_date
    pickup_window pickup_window_label pickup_window_ends_at window_over visit_missed_at expires_at collected_at collected_by
    no_show_at no_show_by cancelled_at expired_at
  ].freeze

  describe "permissions and store scope" do
    it "shows store-scoped staff their own store, fixed, and only its pickups" do
      mine = pickup!(store: store_a, suffix: 41)
      theirs = pickup!(store: store_b, suffix: 42)

      get "/api/v1/admin/pickup_desk", headers: h(clerk_a)
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body["stores"].map { |s| s["id"] }).to eq([ store_a.id ])
      expect(body).to include("store_fixed" => true, "store_id" => store_a.id)
      expect(body["pending"].map { |p| p["id"] }).to eq([ mine.id ])
      expect(body["pending"].first.keys).to match_array(DESK_KEYS)

      get "/api/v1/admin/pickup_desk", params: { store_id: store_b.id }, headers: h(clerk_a)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("wrong_store")
      expect(response.body).not_to include(theirs.confirmation_code)
    end

    it "lets an Owner pick any store, and asks for one before a lookup" do
      pickup!(store: store_b, suffix: 43)
      get "/api/v1/admin/pickup_desk", headers: h(owner)
      expect(response.parsed_body).to include("store_fixed" => false, "store_id" => nil)
      expect(response.parsed_body["stores"].map { |s| s["id"] }).to include(store_a.id, store_b.id)
      expect(response.parsed_body).not_to have_key("pending")

      get "/api/v1/admin/pickup_desk", params: { store_id: store_b.id }, headers: h(owner)
      expect(response.parsed_body["pending"].size).to eq(1)

      lookup(owner, code: "CG-ABC234")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Pick your store first.")
    end

    # Ids are sequential, so naming the store would let a clerk map other stores' orders.
    it "403s another store's pickup without saying which store, and changes nothing" do
      theirs = pickup!(store: store_b, suffix: 44)
      generic = { "code" => "wrong_store", "message" => "This pickup is for another store." }

      lookup(clerk_a, code: theirs.confirmation_code)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body).to include(generic)

      fulfill(theirs, clerk_a)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body).to include(generic)
      no_show(theirs, clerk_a, override_window: true)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body).to include(generic)
      expect(response.body).not_to include(store_b.name)
      expect(theirs.reload.status).to eq("pending_pickup")
      expect(AuditLog.where(target_type: "RewardRedemption", target_id: theirs.id.to_s).where.not(action: "reward_redemption.created")).to be_empty
    end

    it "lets staff with two stores pick either, and 403s a third" do
      store_c = shop_store!(slug: "spec-desk-store-c")
      two = staff_with_roles!([ "pickup-staff", { store: store_a } ], [ "pickup-staff", { store: store_b } ])
      at_b = pickup!(store: store_b, suffix: 60)
      at_c = pickup!(store: store_c, suffix: 61)

      get "/api/v1/admin/pickup_desk", headers: h(two)
      expect(response.parsed_body).to include("store_fixed" => false, "store_id" => nil)
      expect(response.parsed_body["stores"].map { |s| s["id"] }).to contain_exactly(store_a.id, store_b.id)

      get "/api/v1/admin/pickup_desk", params: { store_id: store_b.id }, headers: h(two)
      expect(response.parsed_body["pending"].map { |p| p["id"] }).to eq([ at_b.id ])
      get "/api/v1/admin/pickup_desk", params: { store_id: store_c.id }, headers: h(two)
      expect(response).to have_http_status(:forbidden)
      lookup(two, store_id: store_a.id, code: at_c.confirmation_code)
      expect(response).to have_http_status(:forbidden)
      fulfill(at_c, two)
      expect(response).to have_http_status(:forbidden)
      fulfill(at_b, two)
      expect(response).to have_http_status(:ok)
    end

    it "never lets a browser or proxy cache a desk answer" do
      redemption = pickup!(store: store_a, suffix: 62)
      get "/api/v1/admin/pickup_desk", headers: h(clerk_a)
      expect(response.headers["Cache-Control"]).to eq("no-store")
      lookup(clerk_a, code: redemption.confirmation_code)
      expect(response.headers["Cache-Control"]).to eq("no-store")
      fulfill(redemption, clerk_a)
      expect(response.headers["Cache-Control"]).to eq("no-store")
      lookup(clerk_a, code: "CG-ZZZZZZ")
      expect(response.headers["Cache-Control"]).to eq("no-store")

      # The base controller's refusals too: a deactivated account and a missing two-step sign-in.
      gone = staff_with_roles!([ "pickup-staff", { store: store_a } ], deactivated: true)
      get "/api/v1/admin/pickup_desk", headers: h(gone)
      expect(response.parsed_body["code"]).to eq("staff_deactivated")
      expect(response.headers["Cache-Control"]).to eq("no-store")
      require_staff_mfa!
      get "/api/v1/admin/pickup_desk", headers: staff_headers(owner, mfa: false)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      expect(response.headers["Cache-Control"]).to eq("no-store")
    end

    it "403s every role without pickup.fulfill on all desk endpoints" do
      redemption = pickup!(store: store_a, suffix: 45)
      users = [
        staff_with_roles!("current-guam-marketing"), staff_with_roles!("read-only"), staff_with_roles!("hr"),
        staff_with_roles!(custom_role!("Shop only", "current.rewards_catalog" => "manage", "current.redemptions" => "manage"))
      ]
      users.each do |user|
        [
          [ :get, "/api/v1/admin/pickup_desk", nil ],
          [ :post, "/api/v1/admin/pickup_desk/lookup", { code: redemption.confirmation_code } ],
          [ :post, "/api/v1/admin/pickup_desk/pickups/#{redemption.id}/fulfill", { idempotency_key: key, id_checked: true } ],
          [ :post, "/api/v1/admin/pickup_desk/pickups/#{redemption.id}/no_show", { idempotency_key: key, override_window: true } ]
        ].each do |method, path, params|
          send(method, path, params: params&.to_json, headers: h(user))
          expect(response).to have_http_status(:forbidden), "#{user.primary_role} #{method} #{path} got #{response.status}"
          expect(response.parsed_body["code"]).to eq("insufficient_permission")
          expect(response.headers["Cache-Control"]).to eq("no-store")
        end
      end
      expect(redemption.reload.status).to eq("pending_pickup")
    end

    it "keeps pickup staff out of HR, brands, promotions, branches, settings, staff and bulk redemption lists" do
      %w[
        /api/v1/admin/job_applications /api/v1/admin/job_postings /api/v1/admin/brands /api/v1/admin/promotions
        /api/v1/admin/site_settings /api/v1/admin/staff_users /api/v1/admin/reward_redemptions
        /api/v1/admin/reward_items /api/v1/admin/audit_logs
      ].each do |path|
        get path, headers: h(clerk_a)
        expect(response).to have_http_status(:forbidden), "#{path} got #{response.status}"
      end
      patch "/api/v1/admin/branches/1", params: { branch: { name: "x" } }.to_json, headers: h(clerk_a)
      expect([ 403, 404 ]).to include(response.status)
    end

    it "shows the Rewards pickup section to pickup staff and the Owner only" do
      expect(ability_for(clerk_a).permitted_sections).to include("rewards_pickup")
      expect(ability_for(owner).permitted_sections).to include("rewards_pickup")
      expect(ability_for(staff_with_roles!("current-guam-marketing")).permitted_sections).not_to include("rewards_pickup")
    end

    it "refuses unauthenticated requests and member tokens (401)" do
      get "/api/v1/admin/pickup_desk"
      expect(response).to have_http_status(:unauthorized)
      expect(response.headers["Cache-Control"]).to eq("no-store")
      member = create_active_member!(demo_phone(46))
      post "/api/v1/admin/pickup_desk/lookup", params: { code: "CG-ABC234" }.to_json,
                                               headers: bearer(member_access_token(member)).merge("Content-Type" => "application/json")
      expect(response).to have_http_status(:unauthorized)
    end
  end

  describe "lookup" do
    it "finds a pickup by code however it is typed, with only the desk fields" do
      member = create_active_member!(demo_phone(47))
      member.update!(email: "member@example.test")
      redemption = pickup!(store: store_a, suffix: 47, member: member)
      code = redemption.confirmation_code

      [ code, code.downcase, code.delete_prefix("CG-"), " #{code.downcase.tr('-', ' ')} " ].each do |typed|
        lookup(clerk_a, code: typed)
        expect(response).to have_http_status(:ok), typed
        pickups = response.parsed_body["pickups"]
        expect(pickups.map { |p| p["id"] }).to eq([ redemption.id ])
        expect(pickups.first).to include("item_title" => item.title, "selected_size" => "M",
                                         "pickup_window_label" => "1 – 3 PM", "status" => "pending_pickup")
        expect(pickups.first.keys).to match_array(DESK_KEYS)
      end
      expect(response.body).not_to include("member@example.test", member.phone_e164, member.public_reference, "birth")
      expect(response.parsed_body["pickups"].first["member_reference"]).to include("•")

      lookup(clerk_a, code: "CG-ZZZZZZ")
      expect(response).to have_http_status(:not_found)
      lookup(clerk_a, code: "hello")
      expect(response).to have_http_status(:not_found)
    end

    it "finds a member's pending pickups at this store by phone, normalized like signup, never echoing it" do
      member = create_active_member!(demo_phone(48))
      here = pickup!(store: store_a, suffix: 48, member: member)
      elsewhere = pickup!(store: store_b, suffix: 48, member: member)
      collected = pickup!(store: store_a, suffix: 48, member: member)
      RewardPickupDesk.fulfill!(redemption: collected, staff_user: clerk_a, action_key: key, id_checked: true)
      local = member.phone_e164.delete_prefix("+1") # 10 digits
      typed = "(#{local[0, 3]}) #{local[3, 3]}-#{local[6, 4]}"
      expect(ConsumerPhone.normalize(typed)).to eq(member.phone_e164)

      log = capture_rails_log { lookup(clerk_a, phone: typed) }
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["pickups"].map { |p| p["id"] }).to eq([ here.id ])
      [ member.phone_e164, local, typed, local[3, 7] ].each do |fragment|
        expect(response.body).not_to include(fragment)
        expect(log).not_to include(fragment)
      end
      expect(response.body).not_to include(elsewhere.confirmation_code)

      entry = AuditLog.where(action: "pickup_desk.member_lookup").last
      expect(entry).to have_attributes(actor_staff_user_id: clerk_a.id, target_type: "PickupStore", target_id: store_a.id.to_s)
      expect(entry.metadata_json).to eq("method" => "phone", "has_pending_pickup" => true)
      expect(entry.metadata_json.to_json).not_to include(local[3, 7])

      lookup(clerk_a, phone: "+1 #{local}")
      expect(response.parsed_body["pickups"].map { |p| p["id"] }).to eq([ here.id ])
      lookup(clerk_a, phone: "555-01")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("invalid_phone")
      lookup(clerk_a, phone: typed_phone(99))
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["pickups"]).to eq([])
      expect(AuditLog.where(action: "pickup_desk.member_lookup").last.metadata_json).to include("has_pending_pickup" => false)
    end

    # Neither the answer nor the Activity log may tell a member from a stranger.
    it "answers a member with nothing waiting exactly like an unknown number, in the response and the log" do
      member = create_active_member!(demo_phone(63))
      done = pickup!(store: store_a, suffix: 63, member: member)
      RewardPickupDesk.fulfill!(redemption: done, staff_user: clerk_a, action_key: key, id_checked: true)

      lookup(clerk_a, phone: typed_phone(63))
      known = [ response.status, response.body ]
      known_meta = AuditLog.where(action: "pickup_desk.member_lookup").last.metadata_json
      lookup(clerk_a, phone: typed_phone(98))
      expect([ response.status, response.body ]).to eq(known)
      expect(AuditLog.where(action: "pickup_desk.member_lookup").last.metadata_json).to eq(known_meta)
      expect(known_meta).to eq("method" => "phone", "has_pending_pickup" => false)
    end

    it "finds a member's pending pickups by their full member reference" do
      member = create_active_member!(demo_phone(49))
      redemption = pickup!(store: store_a, suffix: 49, member: member)
      lookup(clerk_a, code: member.public_reference.downcase)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["pickups"].map { |p| p["id"] }).to eq([ redemption.id ])
      expect(response.body).not_to include(member.public_reference)
      expect(AuditLog.where(action: "pickup_desk.member_lookup").last.metadata_json).to include("method" => "reference")
    end

    it "limits phone lookups per staff member (429), and the code search still works" do
      redemption = pickup!(store: store_a, suffix: 50)
      30.times do
        AuditLog.record!(actor: clerk_a, action: "pickup_desk.member_lookup", target_type: "PickupStore",
                         target_id: store_a.id, metadata: { method: "phone", has_pending_pickup: false })
      end
      lookup(clerk_a, phone: typed_phone(50))
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["error"]).to eq("rate_limited")
      lookup(clerk_a, code: redemption.confirmation_code)
      expect(response).to have_http_status(:ok)
      lookup(clerk_b, phone: typed_phone(50))
      expect(response).to have_http_status(:ok)
    end

    it "counts member-reference lookups against the same limit" do
      member = create_active_member!(demo_phone(64))
      29.times do
        AuditLog.record!(actor: clerk_a, action: "pickup_desk.member_lookup", target_type: "PickupStore",
                         target_id: store_a.id, metadata: { method: "phone", has_pending_pickup: false })
      end
      lookup(clerk_a, code: member.public_reference)
      expect(response).to have_http_status(:ok)
      lookup(clerk_a, code: member.public_reference)
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["message"]).to eq("Too many member lookups in a short time. Wait a few minutes, or search by pickup code.")
      expect(AuditLog.where(actor_staff_user_id: clerk_a.id, action: "pickup_desk.member_lookup").count).to eq(30)
      lookup(clerk_a, phone: typed_phone(64))
      expect(response).to have_http_status(:too_many_requests)
    end
  end

  describe "hand-over" do
    it "needs the 21+ ID check, records who checked and when, and audits it" do
      redemption = pickup!(store: store_a, suffix: 51)
      fulfill(redemption, clerk_a, id_checked: false)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("id_check_required")
      expect(redemption.reload.status).to eq("pending_pickup")

      freeze_time do
        fulfill(redemption, clerk_a, idempotency_key: key("tap-1"))
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body).to include("replayed" => false)
        expect(response.parsed_body["pickup"]).to include("status" => "fulfilled", "collected_by" => "Sam Example")
        expect(redemption.reload).to have_attributes(status: "fulfilled", id_checked_by_staff_user_id: clerk_a.id,
                                                     id_checked_at: Time.current, staff_action_key: key("tap-1"))
      end
      audit = AuditLog.find_by(action: "reward_redemption.fulfilled", target_id: redemption.id.to_s)
      expect(audit).to have_attributes(actor_staff_user_id: clerk_a.id)
      expect(audit.metadata_json).to include("confirmation_code" => redemption.confirmation_code, "id_checked" => true)
      expect(item.reload.stock_qty).to eq(3)
    end

    it "replays a double tap (same key) and 409s a second hand-over with who collected it and when" do
      redemption = pickup!(store: store_a, suffix: 52)
      fulfill(redemption, clerk_a, idempotency_key: key("same"))
      fulfill(redemption, clerk_a, idempotency_key: key("same"))
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to include("replayed" => true)
      expect(AuditLog.where(action: "reward_redemption.fulfilled", target_id: redemption.id.to_s).count).to eq(1)

      fulfill(redemption, owner, idempotency_key: key("other-device"))
      expect(response).to have_http_status(:conflict)
      clock = redemption.reload.id_checked_at.in_time_zone("Pacific/Guam").strftime("%-l:%M %p")
      expect(response.parsed_body).to include("code" => "already_collected",
                                              "message" => "Already collected at #{clock} by Sam Example.")

      no_show(redemption, clerk_a, override_window: true)
      expect(response).to have_http_status(:conflict)
      no_show(redemption, clerk_a, idempotency_key: key("same"), override_window: true)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("action_key_reused")

      post "/api/v1/admin/reward_redemptions/#{redemption.id}/cancel", headers: h(owner)
      expect(response).to have_http_status(:conflict)
      expect(redemption.reload.status).to eq("fulfilled")
      expect(RewardLedgerEntry.where(reward_redemption_id: redemption.id, entry_kind: "redemption_refund")).to be_empty
    end

    it "never replays another staff member's key: B reusing A's key gets the plain 409" do
      collected = pickup!(store: store_a, suffix: 65)
      fulfill(collected, clerk_a, idempotency_key: key("shared"))
      expect(response).to have_http_status(:ok)
      fulfill(collected, owner, idempotency_key: key("shared"))
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("already_collected")
      no_show(collected, owner, idempotency_key: key("shared"), override_window: true)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("already_collected")

      missed = pickup!(store: store_a, suffix: 66, booked_at: 3.days.ago)
      no_show(missed, clerk_a, idempotency_key: key("shared-ns"))
      expect(response).to have_http_status(:ok)
      no_show(missed, owner, idempotency_key: key("shared-ns"))
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("not_pending")
      fulfill(missed, owner, idempotency_key: key("shared-ns"))
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("not_collectable")
      expect(AuditLog.where(action: %w[reward_redemption.fulfilled reward_redemption.no_show],
                            target_id: [ collected.id.to_s, missed.id.to_s ]).count).to eq(2)
    end

    it "refuses a hand-over after a cancel or expiry (422) and a malformed key (422)" do
      cancelled = pickup!(store: store_a, suffix: 53)
      RewardRedemptionRefund.cancel!(redemption: cancelled, source: "consumer")
      fulfill(cancelled, clerk_a)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("not_collectable")
      expect(response.parsed_body["message"]).to start_with("This pickup was cancelled")

      expired = pickup!(store: store_a, suffix: 54, booked_at: 12.days.ago)
      RewardRedemptionRefund.expire!(redemption: expired)
      fulfill(expired, clerk_a)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("expired")

      open = pickup!(store: store_a, suffix: 55)
      fulfill(open, clerk_a, idempotency_key: "x")
      expect(response).to have_http_status(:unprocessable_content)
      expect(open.reload.status).to eq("pending_pickup")
    end
  end

  describe "no-show" do
    it "waits for the pickup window to end unless staff confirm the early no-show" do
      member = create_active_member!(demo_phone(56))
      redemption = pickup!(store: store_a, suffix: 56, member: member)
      no_show(redemption, clerk_a)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("window_not_over")
      expect(redemption.reload.status).to eq("pending_pickup")

      no_show(redemption, clerk_a, override_window: true)
      expect(response).to have_http_status(:ok)
      expect(redemption.reload).to have_attributes(status: "no_show", no_show_by_staff_user_id: clerk_a.id)
      expect(AuditLog.find_by(action: "reward_redemption.no_show", target_id: redemption.id.to_s).metadata_json)
        .to include("before_window_end" => true, "refunded_points" => 30)
      expect(balance_of(member)).to eq(100)
    end

    it "refunds the points once after the window, puts the item back, and replays a retry" do
      member = create_active_member!(demo_phone(57))
      redemption = pickup!(store: store_a, suffix: 57, member: member, booked_at: 3.days.ago)
      expect(redemption.window_over?).to be(true)
      expect(item.reload.stock_qty).to eq(3)
      expect(balance_of(member)).to eq(70)

      no_show(redemption, clerk_a, idempotency_key: key("ns"))
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["pickup"]).to include("status" => "no_show", "no_show_by" => "Sam Example")
      no_show(redemption, clerk_a, idempotency_key: key("ns"))
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["replayed"]).to be(true)

      expect(balance_of(member)).to eq(100)
      expect(item.reload.stock_qty).to eq(4)
      refund = RewardLedgerEntry.where(reward_redemption_id: redemption.id, entry_kind: "redemption_refund")
      expect(refund.count).to eq(1)
      expect(refund.first.reason).to eq("No-show pickup #{redemption.confirmation_code}")
      expect(redemption.reload.refunded_ledger_entry_id).to eq(refund.first.id)
      expect(AuditLog.where(action: "reward_redemption.no_show", target_id: redemption.id.to_s).count).to eq(1)

      no_show(redemption, clerk_a, idempotency_key: key("ns-again"))
      expect(response).to have_http_status(:conflict)
      fulfill(redemption, clerk_a)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to start_with("This pickup was marked as a no-show")
      expect(RewardRedemptionRefund.expire!(redemption: redemption, now: 30.days.from_now)).to be_nil
      expect(balance_of(member)).to eq(100)
    end

    it "lists today's done pickups at the store" do
      collected = pickup!(store: store_a, suffix: 58)
      missed = pickup!(store: store_a, suffix: 59, booked_at: 3.days.ago)
      fulfill(collected, clerk_a)
      no_show(missed, clerk_a)
      get "/api/v1/admin/pickup_desk", headers: h(clerk_a)
      done = response.parsed_body["done_today"]
      expect(done.map { |p| [ p["id"], p["status"] ] }).to contain_exactly([ collected.id, "fulfilled" ], [ missed.id, "no_show" ])
      expect(response.parsed_body["pending"]).to eq([])
    end
  end
end
