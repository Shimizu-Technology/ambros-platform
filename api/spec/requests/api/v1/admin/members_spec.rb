require "rails_helper"

# Slice M1: Members lookup and history (`current.members`: view, sensitive). Lookup only: one exact
# phone number, member code or pickup code, never a list or a partial match. A miss and an account
# that can't be shown read the same. The member's page is addressed by a short-lived token bound to
# the staff member, and shows a masked member code and masked phone only.
RSpec.describe "Admin members lookup", type: :request do
  let!(:store) { shop_store!(slug: "spec-members-store") }
  let!(:item) { shop_item!(slug: "spec-members-hat", points: 30, stock: 10) }
  let!(:owner) { staff_with_roles!("owner") }
  let(:members_role) { custom_role!("Members desk #{SecureRandom.hex(3)}", "current.members" => "view") }
  let!(:desk) { staff_with_roles!(members_role) }
  let!(:marketing) { staff_with_roles!("current-guam-marketing") }
  let!(:member) { create_active_member!(demo_phone(71)) }

  before { configure_test_clerk_jwks! }

  def h(user, mfa: true) = staff_headers(user, mfa: mfa).merge("Content-Type" => "application/json")

  def lookup(user, mfa: true, **body)
    post "/api/v1/admin/members/lookup", params: body.to_json, headers: h(user, mfa: mfa)
  end

  def token_for(user, **body)
    lookup(user, **body)
    expect(response).to have_http_status(:ok)
    response.parsed_body.dig("member", "id")
  end

  # A reserved demo number as staff would type it: "671 555 01xx" (built at runtime, never committed).
  def typed_phone(suffix) = demo_phone(suffix).delete_prefix("+1").sub(/\A(\d{3})(\d{3})(\d{4})\z/, '\\1 \\2 \\3')

  def book!(account, booked_at: Time.current)
    grant_points!(account, 100) if balance_of(account) < item.points_cost
    RewardRedemptionCreator.call(account: account, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store, from: booked_at).iso8601,
                                 pickup_window: "mid", size: nil, now: booked_at).redemption
  end

  describe "lookup by each identifier" do
    it "finds a member by the whole phone number, typed with spaces, and never sends it back" do
      lookup(desk, phone: typed_phone(71))
      expect(response).to have_http_status(:ok)
      expect(response.headers["Cache-Control"]).to include("no-store")
      expect(response.parsed_body.keys).to eq([ "member" ])
      expect(response.parsed_body["member"].keys).to eq([ "id" ])
      # Read what the token holds: its random-looking signature can contain any four digits.
      held = Base64.urlsafe_decode64(response.parsed_body.dig("member", "id").split("--").first)
      expect(held).to include("_rails")
      expect(held).not_to include(demo_phone(71)[-4..])
    end

    it "finds a member by member code, in any case and with stray spaces" do
      code = member.public_reference
      lookup(desk, member_code: " #{code.downcase} ")
      expect(response).to have_http_status(:ok)
      expect(response.body).not_to include(code)
    end

    it "finds a member by a pickup code, with or without CG-" do
      redemption = book!(member)
      lookup(desk, pickup_code: redemption.confirmation_code)
      expect(response).to have_http_status(:ok)
      lookup(desk, pickup_code: redemption.confirmation_code.delete_prefix("CG-").downcase)
      expect(response).to have_http_status(:ok)
    end

    it "takes exactly one identifier" do
      lookup(desk, phone: typed_phone(71), member_code: member.public_reference)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to eq("Type a phone number, a member code or a pickup code.")
      lookup(desk)
      expect(response).to have_http_status(:unprocessable_content)
      lookup(desk, q: member.public_reference)
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "never matches part of a phone number or code" do
      lookup(desk, phone: demo_phone(71)[-4..])
      expect(response).to have_http_status(:unprocessable_content)
      lookup(desk, member_code: member.public_reference[0, 8])
      expect(response).to have_http_status(:unprocessable_content)
      lookup(desk, pickup_code: "CG-ABC")
      expect(response).to have_http_status(:unprocessable_content)
    end
  end

  describe "a miss" do
    it "reads the same for an unknown number, an unknown code, a closed account and an unfinished signup" do
      closed = create_active_member!(demo_phone(72))
      closed_code = closed.public_reference
      ConsumerAccountClosure.call(account: closed)
      closed.reload
      expect(closed.status).to eq("closed")
      unfinished = create_active_member!(demo_phone(73)).tap { |a| a.update_columns(status: "pending_verification") }

      answers = [
        { phone: typed_phone(79) },
        { member_code: "CGR-ZZZZZZZZZZ" },
        { pickup_code: "CG-ZZZZZZ" },
        { member_code: closed_code },
        { phone: typed_phone(73) },
        { member_code: unfinished.public_reference }
      ].map do |body|
        lookup(desk, **body)
        [ response.status, response.parsed_body ]
      end
      expect(answers.uniq).to eq([ [ 404, { "error" => "not_found", "code" => "member_not_found",
                                            "message" => "No member found. Check the number or code and try again." } ] ])
    end
  end

  describe "permission and two-step sign-in" do
    it "403s a page whose token was issued before the permission was taken away" do
      token = token_for(desk, member_code: member.public_reference)
      members_role.staff_role_permissions.where(permission_key: "current.members").delete_all
      get "/api/v1/admin/members/#{token}", headers: h(desk)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("insufficient_permission")
      get "/api/v1/admin/members/#{token}/ledger", headers: h(desk)
      expect(response).to have_http_status(:forbidden)
    end

    it "403s a role holding current.members assigned to one island only (it's an all-islands permission)" do
      island = Branch.create!(slug: "spec-members-island", name: "Spec Members Island", territory_code: "GU", timezone: "Pacific/Guam")
      islander = staff_with_roles!([ members_role, { branch: island } ])
      lookup(islander, member_code: member.public_reference)
      expect(response).to have_http_status(:forbidden)
      expect(ability_for(islander).permitted_sections).not_to include("members")
    end

    it "403s staff without current.members, even the Rewards marketing role" do
      lookup(marketing, member_code: member.public_reference)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body).to include("code" => "insufficient_permission")
      expect(response.headers["Cache-Control"]).to include("no-store")

      token = token_for(desk, member_code: member.public_reference)
      get "/api/v1/admin/members/#{token}", headers: h(marketing)
      expect(response).to have_http_status(:forbidden)
      expect(AuditLog.where(actor_staff_user_id: marketing.id, action: "member.lookup")).to be_empty
    end

    it "is a sensitive permission: two-step sign-in once the Owner turns it on" do
      expect(StaffPermissionCatalog.sensitive_keys).to include("current.members")
      expect(ability_for(desk).permitted_sections).to include("members")
      expect(ability_for(marketing).permitted_sections).not_to include("members")
      require_staff_mfa!

      lookup(desk, mfa: false, member_code: member.public_reference)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      expect(response.headers["Cache-Control"]).to include("no-store")

      lookup(desk, mfa: true, member_code: member.public_reference)
      expect(response).to have_http_status(:ok)
    end

    it "lets an Owner look members up" do
      lookup(owner, member_code: member.public_reference)
      expect(response).to have_http_status(:ok)
    end
  end

  describe "the activity log" do
    it "records each lookup and its method, never what was typed" do
      redemption = book!(member)
      lookup(desk, phone: typed_phone(71))
      lookup(desk, member_code: member.public_reference)
      lookup(desk, pickup_code: redemption.confirmation_code)
      lookup(desk, phone: typed_phone(79))

      entries = AuditLog.where(actor_staff_user_id: desk.id, action: "member.lookup").order(:id)
      expect(entries.map { |e| e.metadata_json["method"] }).to eq(%w[phone member_code pickup_code phone])
      expect(entries.map { |e| e.metadata_json["found"] }).to eq([ true, true, true, false ])
      expect(entries.map(&:target_id)).to eq([ member.id.to_s ] * 3 + [ "none" ])
      dump = entries.map { |e| e.metadata_json.to_json }.join
      [ demo_phone(71), demo_phone(71)[-4..], demo_phone(79)[-4..], member.public_reference,
        redemption.confirmation_code ].each { |secret| expect(dump).not_to include(secret) }
    end

    # The request lines (what production logs at its info level); debug SQL lines aren't kept there.
    it "keeps the typed number and codes out of the request log" do
      redemption = book!(member)
      log = capture_rails_log do
        lookup(desk, phone: typed_phone(71))
        lookup(desk, member_code: member.public_reference)
        lookup(desk, pickup_code: redemption.confirmation_code)
      end
      log = log.lines.grep_v(/SELECT|INSERT|UPDATE/).join
      expect(log.scan('"[FILTERED]"').size).to be >= 3
      expect(log).not_to include(typed_phone(71))
      expect(log).not_to include(member.public_reference)
      expect(log).not_to include(redemption.confirmation_code)
    end
  end

  describe "rate limits" do
    it "allows 30 lookups per staff member in 10 minutes, misses included, then 429s" do
      stub_const("AdminMemberLookupThrottle::LIMIT", 3)
      # A typo never spends the budget.
      lookup(desk, phone: "12")
      expect(response).to have_http_status(:unprocessable_content)
      3.times { |i| lookup(desk, phone: typed_phone(80 + i)) }
      expect(response).to have_http_status(:not_found)
      lookup(desk, member_code: member.public_reference)
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["code"]).to eq("lookup_limited")
      expect(response.headers["Retry-After"]).to eq("600")

      # Another staff member has their own budget, and old lookups age out.
      lookup(owner, member_code: member.public_reference)
      expect(response).to have_http_status(:ok)
      travel 11.minutes do
        lookup(desk, member_code: member.public_reference)
        expect(response).to have_http_status(:ok)
      end
    end

    it "shares one budget of 30 with the pickup desk and the Pickups list's member filter" do
      book!(member)
      10.times { lookup(owner, member_code: member.public_reference) }
      expect(response).to have_http_status(:ok)
      10.times do
        post "/api/v1/admin/pickup_desk/lookup", params: { store_id: store.id, phone: typed_phone(71) }.to_json, headers: h(owner)
      end
      expect(response).to have_http_status(:ok)
      10.times { get "/api/v1/admin/reward_redemptions", params: { member: member.public_reference }, headers: h(owner) }
      expect(response).to have_http_status(:ok)
      expect(AdminMemberLookupThrottle.used(owner)).to eq(30)

      # The 31st, by any of the three ways, is refused and isn't logged.
      lookup(owner, member_code: member.public_reference)
      expect(response).to have_http_status(:too_many_requests)
      post "/api/v1/admin/pickup_desk/lookup", params: { store_id: store.id, phone: typed_phone(71) }.to_json, headers: h(owner)
      expect(response).to have_http_status(:too_many_requests)
      expect(response.parsed_body["code"]).to eq("lookup_limited")
      get "/api/v1/admin/reward_redemptions", params: { member: member.public_reference }, headers: h(owner)
      expect(response).to have_http_status(:too_many_requests)
      expect(AdminMemberLookupThrottle.used(owner)).to eq(30)

      # A pickup code at the desk isn't a member lookup, so it still works.
      post "/api/v1/admin/pickup_desk/lookup", params: { store_id: store.id, code: member.reward_redemptions.first.confirmation_code }.to_json,
                                               headers: h(owner)
      expect(response).to have_http_status(:ok)
    end

    context "per connection" do
      around do |example|
        original_store = Rack::Attack.cache.store
        Rack::Attack.cache.store = ActiveSupport::Cache::MemoryStore.new
        example.run
      ensure
        Rack::Attack.cache.store = original_store
      end

      it "429s one connection past the limit, whoever is signed in" do
        stub_const("Rack::Attack::MEMBER_LOOKUP_THROTTLE_LIMIT", 2)
        ip = { "REMOTE_ADDR" => "203.0.113.91" }
        post "/api/v1/admin/members/lookup", params: { member_code: member.public_reference }.to_json, headers: h(desk).merge(ip)
        post "/api/v1/admin/members/lookup", params: { member_code: member.public_reference }.to_json, headers: h(owner).merge(ip)
        expect(response).to have_http_status(:ok)
        post "/api/v1/admin/members/lookup.json", params: { member_code: member.public_reference }.to_json, headers: h(owner).merge(ip)
        expect(response).to have_http_status(:too_many_requests)
      end
    end
  end

  describe "the member's page" do
    it "shows the masked code and phone, status, joined date, balance, points history and pickups" do
      brand = reward_brand(slug: "spec-members-lager", name: "Synthetic Lager")
      grant_points!(member, 100, brand: brand)
      kept = book!(member)
      cancelled = book!(member)
      RewardRedemptionRefund.cancel!(redemption: cancelled, source: "staff", staff_user: owner, request_id: "spec")

      token = token_for(desk, member_code: member.public_reference)
      get "/api/v1/admin/members/#{token}", headers: h(desk)
      expect(response).to have_http_status(:ok)
      expect(response.headers["Cache-Control"]).to include("no-store")
      body = response.parsed_body

      expect(body["member"]).to include(
        "id" => token, "status" => "active", "status_label" => "Active",
        "member_reference" => member.masked_reference, "phone_masked" => "•••-•••-••#{demo_phone(71)[-2..]}",
        "points_balance" => 100 - 30, "points_earned" => 100, "points_spent" => 60, "points_returned" => 30
      )
      expect(body["member"]["points_balance"]).to eq(balance_of(member))
      expect(body["member"]["joined_at"]).to be_present
      expect(response.body).not_to include(member.public_reference)
      expect(response.body).not_to include(demo_phone(71))
      # Without the token, whose random-looking signature can contain any four digits.
      expect(response.body.gsub(token, "")).not_to include(demo_phone(71)[-4..])
      expect(response.body).not_to include(member.id.to_s.then { |id| "\"consumer_account_id\":#{id}" })

      kinds = body["ledger"].map { |row| [ row["kind"], row["points"] ] }
      expect(kinds).to eq([ [ "redemption_refund", 30 ], [ "redemption", -30 ], [ "redemption", -30 ], [ "qr_claim", 100 ] ])
      claim = body["ledger"].last
      expect(claim).to include("description" => "Scanned a Synthetic Lager card", "brand" => "Synthetic Lager")
      expect(claim["batch_label"]).to start_with("Spec grant")
      expect(body["ledger"].first).to include("description" => "Points returned: cancelled by staff",
                                              "pickup_code" => cancelled.confirmation_code)

      expect(body["redemptions"].map { |r| [ r["confirmation_code"], r["status"] ] })
        .to eq([ [ cancelled.confirmation_code, "cancelled" ], [ kept.confirmation_code, "pending_pickup" ] ])
      expect(body["redemptions"].first).to include("item_title" => item.title, "cancel_source" => "staff",
                                                   "cancelled_by" => owner.full_name,
                                                   "pickup_store" => { "id" => store.id, "name" => store.name })
      expect(body["ledger_next"]).to be_nil
      expect(body["redemptions_next"]).to be_nil
    end

    it "shows each channel's consent status and the consent history, read-only and without the contact" do
      member.update!(email: "member71@example.test")
      ActiveRecord::Base.transaction do
        ConsentRecorder.opt_in!(account: member, channel: "sms", source: "signup", version: ConsentWording.version("sms_signup"),
                                text: "words", at: 2.days.ago)
        ConsentRecorder.opt_in!(account: member, channel: "email", source: "signup", version: ConsentWording.version("email"),
                                text: "words", at: 2.days.ago)
        ConsentRecorder.opt_out!(account: member, channel: "email", source: "unsubscribe_link", at: 1.day.ago)
      end

      token = token_for(desk, member_code: member.public_reference)
      get "/api/v1/admin/members/#{token}", headers: h(desk)
      consent = response.parsed_body.dig("member", "consent")
      expect(consent["sms"]).to include("opted_in" => true, "sendable" => true, "status_label" => "On")
      expect(consent["email"]).to include("opted_in" => false, "sendable" => false, "status_label" => "Off")

      expect(consent).to include("email_on_file" => true, "email_verified" => false)
      expect(consent["history"].map { |row| row.values_at("channel", "action", "source_label") }).to eq(
        [ [ "email", "opt_out", "Unsubscribe link" ], [ "email", "opt_in", "When they joined" ],
          [ "sms", "opt_in", "When they joined" ] ]
      )
      expect(consent["history"].first).to include("other_account" => false)
      expect(response.body).not_to include("member71@example.test", demo_phone(71), "contact_hmac", "words")

      # Back on, but the address isn't confirmed yet: on, waiting.
      ActiveRecord::Base.transaction do
        ConsentRecorder.opt_in!(account: member, channel: "email", source: "preferences",
                                version: ConsentWording.version("email"), text: "words", at: Time.current)
      end
      get "/api/v1/admin/members/#{token}", headers: h(desk)
      expect(response.parsed_body.dig("member", "consent", "email"))
        .to include("opted_in" => true, "sendable" => false, "status_label" => "On, waiting for the email to be confirmed")

      # Read-only: there is no route that changes consent from here.
      patch "/api/v1/admin/members/#{token}", params: { sms_marketing_opt_in: false }.to_json, headers: h(desk)
      expect(response).to have_http_status(:not_found)
    end

    it "pages points history and pickups, newest first" do
      stub_const("AdminMemberHistory::PER_PAGE", 2)
      grant_points!(member, 200)
      codes = Array.new(3) { book!(member).confirmation_code }

      token = token_for(desk, member_code: member.public_reference)
      get "/api/v1/admin/members/#{token}", headers: h(desk)
      body = response.parsed_body
      expect(body["redemptions"].map { |r| r["confirmation_code"] }).to eq(codes.reverse.first(2))
      expect(body["ledger"].size).to eq(2)

      get "/api/v1/admin/members/#{token}/redemptions", params: { before: body["redemptions_next"] }, headers: h(desk)
      expect(response).to have_http_status(:ok)
      expect(response.headers["Cache-Control"]).to include("no-store")
      expect(response.parsed_body["redemptions"].map { |r| r["confirmation_code"] }).to eq([ codes.first ])
      expect(response.parsed_body["redemptions_next"]).to be_nil

      seen = body["ledger"].map { |r| r["id"] }
      cursor = body["ledger_next"]
      while cursor
        get "/api/v1/admin/members/#{token}/ledger", params: { before: cursor }, headers: h(desk)
        expect(response).to have_http_status(:ok)
        seen += response.parsed_body["ledger"].map { |r| r["id"] }
        cursor = response.parsed_body["ledger_next"]
      end
      expect(seen).to eq(member.reward_ledger_entries.order(id: :desc).pluck(:id))

      get "/api/v1/admin/members/#{token}/ledger", params: { before: "abc" }, headers: h(desk)
      expect(response).to have_http_status(:unprocessable_content)
    end

    it "never shows another member's rows" do
      other = create_active_member!(demo_phone(74))
      theirs = book!(other)
      token = token_for(desk, member_code: member.public_reference)
      get "/api/v1/admin/members/#{token}", headers: h(desk)
      expect(response.parsed_body["redemptions"]).to eq([])
      expect(response.body).not_to include(theirs.confirmation_code)
      get "/api/v1/admin/members/#{token}/redemptions", params: { before: theirs.id + 1 }, headers: h(desk)
      expect(response.parsed_body["redemptions"]).to eq([])
    end

    it "runs the same number of queries for a long history as a short one" do
      RewardRedemptionRefund.cancel!(redemption: book!(member), source: "staff", staff_user: owner, request_id: "spec")
      token = token_for(desk, member_code: member.public_reference)
      short = count_queries { get "/api/v1/admin/members/#{token}", headers: h(desk) }

      grant_points!(member, 300, brand: reward_brand(slug: "spec-members-other", name: "Synthetic Other"))
      4.times { book!(member) }
      RewardRedemptionRefund.cancel!(redemption: member.reward_redemptions.last, source: "staff", staff_user: owner, request_id: "spec")
      long = count_queries { get "/api/v1/admin/members/#{token}", headers: h(desk) }
      expect(long).to eq(short)
      expect(long).to be <= 30
    end
  end

  describe "the page address" do
    it "can't be a raw id, forged, or used by another staff member" do
      token = token_for(desk, member_code: member.public_reference)
      not_found = { "code" => "member_not_found" }

      get "/api/v1/admin/members/#{member.id}", headers: h(desk)
      expect(response).to have_http_status(:not_found)
      expect(response.parsed_body).to include(not_found)

      forged = "#{token[0..-3]}#{token[-2] == 'A' ? 'B' : 'A'}#{token[-1]}"
      get "/api/v1/admin/members/#{forged}", headers: h(desk)
      expect(response).to have_http_status(:not_found)

      data, = token.split("--")
      tampered = Base64.urlsafe_encode64(Base64.urlsafe_decode64(data).sub(/"a":\d+/, "\"a\":#{member.id + 1}"))
      get "/api/v1/admin/members/#{tampered}--#{token.split('--').last}", headers: h(desk)
      expect(response).to have_http_status(:not_found)

      # Another staff member with the same permission can't use it: they look the member up themselves.
      other_desk = staff_with_roles!(members_role)
      get "/api/v1/admin/members/#{token}", headers: h(other_desk)
      expect(response).to have_http_status(:not_found)
      get "/api/v1/admin/members/#{token}/ledger", headers: h(other_desk)
      expect(response).to have_http_status(:not_found)
      get "/api/v1/admin/members/#{token}", headers: h(desk)
      expect(response).to have_http_status(:ok)
    end

    it "runs out after 30 minutes" do
      token = token_for(desk, member_code: member.public_reference)
      travel 31.minutes do
        get "/api/v1/admin/members/#{token}", headers: h(desk)
        expect(response).to have_http_status(:not_found)
        expect(response.parsed_body["message"]).to eq("No member found. Check the number or code and try again.")
      end
    end
  end
end
