require "rails_helper"

# Slice M2: staff change one member after an exact lookup. Points adjustments (current.member_points),
# pause / unpause / close (current.member_accounts), each on top of current.members. Points never go
# below zero, non-Owners move at most 250 a time, a request key stops a double tap, a paused
# member can't sign in, and every change is in the activity log.
RSpec.describe "Admin member actions", type: :request do
  let!(:store) { shop_store!(slug: "spec-member-actions-store") }
  let!(:item) { shop_item!(slug: "spec-member-actions-hat", points: 30, stock: 10) }
  let!(:owner) { staff_with_roles!("owner") }
  let(:lookup_role) { custom_role!("Members lookup #{SecureRandom.hex(3)}", "current.members" => "view") }
  let(:points_role) do
    custom_role!("Members points #{SecureRandom.hex(3)}", "current.members" => "view", "current.member_points" => "manage")
  end
  let(:accounts_role) do
    custom_role!("Members accounts #{SecureRandom.hex(3)}", "current.members" => "view", "current.member_accounts" => "manage")
  end
  let!(:viewer) { staff_with_roles!(lookup_role) }
  let!(:points_staff) { staff_with_roles!(points_role) }
  let!(:accounts_staff) { staff_with_roles!(accounts_role) }
  let!(:member) { create_active_member!(demo_phone(81)) }

  before do
    configure_test_clerk_jwks!
    grant_points!(member, 100)
  end

  def h(user) = staff_headers(user, mfa: true).merge("Content-Type" => "application/json")

  def token_for(user, account = member)
    post "/api/v1/admin/members/lookup", params: { member_code: account.public_reference }.to_json, headers: h(user)
    expect(response).to have_http_status(:ok)
    response.parsed_body.dig("member", "id")
  end

  def act(user, action, token: token_for(user), **body)
    post "/api/v1/admin/members/#{token}/#{action}", params: body.to_json, headers: h(user)
  end

  def adjust(user, points:, reason: "scan_failed", note: "Card would not scan at the store", request_key: SecureRandom.uuid, **rest)
    act(user, "adjust_points", points: points, reason: reason, note: note, request_key: request_key, **rest)
  end

  def book!(account)
    RewardRedemptionCreator.call(account: account, item_ref: item.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store).iso8601, pickup_window: "mid", size: nil).redemption
  end

  def adjustments = RewardLedgerEntry.where(consumer_account_id: member.id, entry_kind: "staff_adjustment")

  describe "permissions" do
    it "needs current.member_points to adjust and current.member_accounts to pause or close" do
      token = token_for(viewer)
      %w[adjust_points suspend unsuspend close].each do |action|
        act(viewer, action, token: token, points: 5, reason: "x", note: "x")
        expect(response).to have_http_status(:forbidden), action
      end

      token = token_for(points_staff)
      %w[suspend unsuspend close].each do |action|
        act(points_staff, action, token: token, reason: "x")
        expect(response).to have_http_status(:forbidden), action
      end

      adjust(accounts_staff, points: 5)
      expect(response).to have_http_status(:forbidden)
      expect(adjustments).to be_empty
      expect(member.reload.status).to eq("active")
    end

    it "marks both new permissions sensitive, so two-step sign-in applies" do
      expect(StaffPermissionCatalog.sensitive_keys).to include("current.member_points", "current.member_accounts")
    end
  end

  describe "points adjustments" do
    it "adds points with a reason, shows them in plain words, and logs who and why without the note" do
      adjust(points_staff, points: 40, reason: "scan_failed", note: "Card 12 smudged")
      expect(response).to have_http_status(:ok)
      body = response.parsed_body
      expect(body.dig("member", "points_balance")).to eq(140)
      expect(body.dig("member", "points_adjusted")).to eq(40)
      row = body["ledger"].first
      expect(row).to include("kind" => "staff_adjustment", "points" => 40,
                             "description" => "Adjusted by Current Guam: scan failed")
      expect(row["adjustment"]).to include("reason" => "scan_failed", "note" => "Card 12 smudged",
                                           "by" => points_staff.full_name)

      entry = adjustments.sole
      expect(entry.reason).to eq("Adjusted by Current Guam: scan failed")
      log = AuditLog.where(action: "member.points_adjusted", target_id: member.id.to_s).sole
      expect(log.actor_staff_user_id).to eq(points_staff.id)
      expect(log.metadata_json).to include("points" => 40, "reason" => "scan_failed", "balance_after" => 140)
      expect(log.metadata_json.to_s).not_to include("smudged")
    end

    it "takes points away, but never below zero" do
      adjust(points_staff, points: -101, reason: "correction")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("would_go_negative")
      expect(balance_of(member)).to eq(100)

      adjust(points_staff, points: -100, reason: "correction")
      expect(response).to have_http_status(:ok)
      expect(balance_of(member)).to eq(0)

      adjust(points_staff, points: -1, reason: "correction")
      expect(response.parsed_body["code"]).to eq("would_go_negative")
      expect(balance_of(member)).to eq(0)
    end

    it "caps a non-Owner at 250 either way; an Owner may go further" do
      adjust(points_staff, points: 251)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("over_limit")
      adjust(points_staff, points: -251, reason: "correction")
      expect(response.parsed_body["code"]).to eq("over_limit")
      adjust(points_staff, points: 250)
      expect(response).to have_http_status(:ok)

      adjust(owner, points: 2_000, reason: "goodwill")
      expect(response).to have_http_status(:ok)
      expect(balance_of(member)).to eq(2_350)
      adjust(owner, points: 100_001, reason: "goodwill")
      expect(response.parsed_body["code"]).to eq("owner_over_limit")
    end

    it "refuses 0, fractions, unknown reasons, a blank note and a bad request key" do
      [
        [ { points: 0 }, "invalid_points" ], [ { points: "1.5" }, "invalid_points" ], [ { points: "ten" }, "invalid_points" ],
        [ { points: 5, reason: "bribe" }, "invalid_reason" ], [ { points: 5, note: "   " }, "note_required" ],
        [ { points: 5, note: "x" * 501 }, "note_too_long" ], [ { points: 5, request_key: "short" }, "invalid_request_key" ]
      ].each do |body, code|
        adjust(points_staff, **body)
        expect(response).to have_http_status(:unprocessable_content), body.inspect
        expect(response.parsed_body["code"]).to eq(code)
      end
      expect(adjustments).to be_empty
    end

    it "turns a double tap into one adjustment, and refuses the same key with different points" do
      key = SecureRandom.uuid
      token = token_for(points_staff)
      2.times do
        act(points_staff, "adjust_points", token: token, points: 25, reason: "goodwill", note: "Sorry for the wait", request_key: key)
        expect(response).to have_http_status(:ok)
      end
      expect(adjustments.count).to eq(1)
      expect(balance_of(member)).to eq(125)

      act(points_staff, "adjust_points", token: token, points: 30, reason: "goodwill", note: "Sorry", request_key: key)
      expect(response).to have_http_status(:conflict)
      # An edited note is a different change too; the saved row keeps its note.
      act(points_staff, "adjust_points", token: token, points: 25, reason: "goodwill", note: "Edited note", request_key: key)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("request_key_reused")
      expect(adjustments.sole.adjustment_note).to eq("Sorry for the wait")
      expect(balance_of(member)).to eq(125)
    end

    it "is refused by the database without a reason, a note or a staff member, or on another kind" do
      base = { consumer_account_id: member.id, entry_kind: "staff_adjustment", delta_points: 5, reason: "x",
               adjusted_by_staff_user_id: owner.id, adjustment_reason: "goodwill", adjustment_note: "ok" }
      [
        base.merge(adjustment_note: nil), base.merge(adjustment_note: "  "), base.merge(adjustment_reason: "bribe"),
        base.merge(adjustment_reason: nil),
        base.merge(adjusted_by_staff_user_id: nil), base.merge(delta_points: 200_000),
        base.merge(entry_kind: "qr_claim", reward_qr_code_id: nil)
      ].each do |attrs|
        sql = RewardLedgerEntry.sanitize_sql_array([ <<~SQL, attrs.merge(key: "spec:#{SecureRandom.hex(4)}") ])
          INSERT INTO reward_ledger_entries (consumer_account_id, entry_kind, delta_points, reason, idempotency_key,
            adjusted_by_staff_user_id, adjustment_reason, adjustment_note)
          VALUES (:consumer_account_id, :entry_kind, :delta_points, :reason, :key, :adjusted_by_staff_user_id,
            :adjustment_reason, :adjustment_note)
        SQL
        expect { ActiveRecord::Base.transaction(requires_new: true) { ActiveRecord::Base.connection.execute(sql) } }
          .to raise_error(ActiveRecord::StatementInvalid, /check constraint/i), attrs.inspect
      end
    end
  end

  describe "pause and unpause" do
    before do
      stub_env("OTP_DELIVERY_MODE" => "sandbox", "SANDBOX_OTP_ALLOWLIST" => demo_phone(81), "PLATFORM_MODE" => nil)
      capture_sandbox_otps!
    end

    def request_code
      post "/api/v1/rewards/otp", params: { phone: demo_phone(81) }.to_json, headers: json_headers
    end

    it "needs a reason" do
      act(accounts_staff, "suspend", reason: "  ")
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("suspend_reason_required")
      expect(member.reload.status).to eq("active")
    end

    it "pauses: ends sessions, refuses sign-in codes and signup in plain words, keeps pickups unless asked" do
      session = ConsumerTokens.issue!(member)
      pickup = book!(member)
      token = token_for(accounts_staff)

      act(accounts_staff, "suspend", token: token, reason: "Card farming at Dededo", cancel_pickups: false)
      expect(response).to have_http_status(:ok)
      body = response.parsed_body["member"]
      expect(body).to include("status" => "suspended", "status_label" => "Paused", "waiting_pickups" => 1)
      expect(body["suspension"]).to include("reason" => "Card farming at Dededo", "by" => accounts_staff.full_name)
      expect(pickup.reload.status).to eq("pending_pickup")

      expect(ConsumerSession.where(consumer_account_id: member.id, revoked_at: nil)).to be_empty
      refresh_with(session.refresh_token)
      expect(response).to have_http_status(:unauthorized)

      # No code, and the same answer an unknown number gets: nothing outside says it's paused.
      request_code
      expect(response).to have_http_status(:accepted)
      expect(response.parsed_body).not_to have_key("sandbox_otp")
      expect(sandbox_outbox).to be_empty

      post "/api/v1/rewards/signup", params: signup_payload(birth_date: "1990-06-15", phone: demo_phone(81)).to_json,
                                     headers: json_headers
      expect(response).to have_http_status(:accepted)
      expect(member.reload.status).to eq("suspended")
      expect(ConsumerOtpChallenge.where(consumer_account_id: member.id)).to be_empty

      # Staff can still find a paused member.
      expect(token_for(accounts_staff)).to be_present
      act(accounts_staff, "suspend", token: token, reason: "again")
      expect(response).to have_http_status(:conflict)

      act(accounts_staff, "unsuspend", token: token)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["member"]).to include("status" => "active", "suspension" => nil)
      expect(member.reload).to have_attributes(suspended_at: nil, suspended_reason: nil, suspended_by_staff_user_id: nil)
      request_code
      expect(response).to have_http_status(:accepted)

      expect(AuditLog.where(target_type: "ConsumerAccount", target_id: member.id.to_s).pluck(:action))
        .to include("member.suspended", "member.unsuspended")
    end

    it "can cancel the waiting pickups when pausing, points back" do
      pickup = book!(member)
      expect(balance_of(member)).to eq(70)

      act(accounts_staff, "suspend", reason: "Shared account", cancel_pickups: true)
      expect(response).to have_http_status(:ok)
      expect(pickup.reload).to have_attributes(status: "cancelled", cancel_source: "staff",
                                               cancelled_by_staff_user_id: accounts_staff.id)
      expect(balance_of(member)).to eq(100)
      expect(item.reload.stock_qty).to eq(10)
      log = AuditLog.where(action: "member.suspended", target_id: member.id.to_s).sole
      expect(log.metadata_json).to eq("cancelled_pickups" => 1)
    end

    # The member's own request passed sign-in just before staff paused the account: the service,
    # under the lock, still refuses it, so the paused account isn't closed and nothing is refunded.
    it "refuses the member's own closure and pickup cancel once the account is paused" do
      pickup = book!(member)
      stale = ConsumerAccount.find(member.id)
      act(accounts_staff, "suspend", reason: "Card farming")
      expect(response).to have_http_status(:ok)

      expect { ConsumerAccountClosure.call(account: stale) }
        .to raise_error(ConsumerAuthError) { |e| expect(e.code).to eq("invalid_consumer_token") }
      expect(member.reload).to have_attributes(status: "suspended", phone_e164: demo_phone(81))

      expect { RewardRedemptionRefund.cancel!(redemption: pickup, source: "consumer") }
        .to raise_error(ConsumerAuthError) { |e| expect(e.code).to eq("invalid_consumer_token") }
      expect(pickup.reload.status).to eq("pending_pickup")
      expect(balance_of(member)).to eq(70)
    end

    it "still lets staff adjust a paused member's points" do
      act(accounts_staff, "suspend", reason: "Checking a report")
      adjust(points_staff, points: -10, reason: "correction")
      expect(response).to have_http_status(:ok)
      expect(balance_of(member)).to eq(90)
    end

    it "is refused by the database without a reason, or with suspension columns on another status" do
      [ { status: "suspended" }, { suspended_reason: "x" }, { status: "suspended", suspended_at: Time.current, suspended_reason: " " } ]
        .each do |changes|
          expect { ActiveRecord::Base.transaction(requires_new: true) { member.update_columns(changes) } }
            .to raise_error(ActiveRecord::StatementInvalid, /suspension_shape/), changes.inspect
        end
    end
  end

  describe "closing an account for a member" do
    it "cancels waiting pickups, removes the phone and email, logs it, and the member can't be opened again" do
      pickup = book!(member)
      token = token_for(accounts_staff)

      act(accounts_staff, "close", token: token)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to eq("closed" => true)

      expect(member.reload).to have_attributes(status: "closed", phone_e164: nil, email: nil)
      expect(pickup.reload).to have_attributes(status: "cancelled", cancel_source: "staff")
      expect(balance_of(member)).to eq(100)
      log = AuditLog.where(action: "member.account_closed", target_id: member.id.to_s).sole
      expect(log.actor_staff_user_id).to eq(accounts_staff.id)

      get "/api/v1/admin/members/#{token}", headers: h(accounts_staff)
      expect(response).to have_http_status(:not_found)
      act(accounts_staff, "close", token: token)
      expect(response).to have_http_status(:not_found)
    end

    it "closes a paused member too, clearing the pause" do
      act(accounts_staff, "suspend", reason: "Abuse at a store")
      act(accounts_staff, "close")
      expect(response).to have_http_status(:ok)
      expect(member.reload).to have_attributes(status: "closed", suspended_reason: nil, suspended_at: nil)
    end
  end
end
