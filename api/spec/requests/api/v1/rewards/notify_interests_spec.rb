require "rails_helper"

# Slice N3: the member's own Notify me list (LC-27).
RSpec.describe "Rewards Notify me", type: :request do
  let(:member) { create_active_member!(demo_phone(71)) }
  let(:other) { create_active_member!(demo_phone(72)) }
  let(:upcoming) { create_promotion!(brands: [ promo_brand("spec-notify-lager") ], starts_at: 2.days.from_now) }
  let(:sold_out) { shop_item!(slug: "spec-notify-hat", stock: 0) }

  def headers_for(account) = json_headers(bearer(member_access_token(account)))

  def ask(account, type, id)
    post "/api/v1/rewards/notify_interests", params: { target_type: type, target_id: id }.to_json,
                                             headers: headers_for(account)
  end

  def list(account)
    get "/api/v1/rewards/notify_interests", headers: headers_for(account)
    response.parsed_body.fetch("interests")
  end

  it "saves interest in a promotion that hasn't started and a sold-out item, once each" do
    ask(member, "promotion", upcoming.id)
    expect(response).to have_http_status(:created)
    expect(response.parsed_body).to include("status" => "recorded")
    ask(member, "promotion", upcoming.id)
    expect(response).to have_http_status(:created)
    ask(member, "reward_item", sold_out.id)
    expect(response).to have_http_status(:created)

    expect(NotifyInterest.active.where(consumer_account: member).count).to eq(2)
    expect(list(member).map { |row| row.slice("target_type", "target_id") })
      .to eq([ { "target_type" => "promotion", "target_id" => upcoming.id },
               { "target_type" => "reward_item", "target_id" => sold_out.id } ])
  end

  it "shows and cancels only the member's own interests" do
    ask(member, "promotion", upcoming.id)
    ask(other, "promotion", upcoming.id)
    expect(list(other).size).to eq(1)

    delete "/api/v1/rewards/notify_interests/promotion/#{upcoming.id}", headers: headers_for(member)
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body).to eq("status" => "removed")
    expect(list(member)).to eq([])
    expect(list(other).size).to eq(1)
    expect(NotifyInterest.find_by(consumer_account: member)).to have_attributes(cancel_reason: "member")

    # Asking again after cancelling makes a new active row.
    ask(member, "promotion", upcoming.id)
    expect(list(member).size).to eq(1)
  end

  it "refuses what can't be waited on" do
    running = create_promotion!(brands: [ promo_brand("spec-notify-lager") ], starts_at: 1.hour.ago)
    ask(member, "promotion", running.id)
    expect(response).to have_http_status(:unprocessable_content)
    expect(response.parsed_body["code"]).to eq("already_started")

    in_stock = shop_item!(slug: "spec-notify-in-stock", stock: 3)
    ask(member, "reward_item", in_stock.id)
    expect(response.parsed_body["code"]).to eq("in_stock")

    hidden = create_promotion!(brands: [ promo_brand("spec-notify-lager") ], starts_at: 2.days.from_now, active: false)
    ask(member, "promotion", hidden.id)
    expect(response).to have_http_status(:not_found)
    ask(member, "event", 1)
    expect(response).to have_http_status(:not_found)
    ask(member, "reward_item", "1 OR 1=1")
    expect(response).to have_http_status(:not_found)
    expect(NotifyInterest.count).to eq(0)
  end

  it "refuses past the per-member limit" do
    stub_const("NotifyInterest::MAX_ACTIVE_PER_MEMBER", 1)
    ask(member, "promotion", upcoming.id)
    expect(response).to have_http_status(:created)
    ask(member, "reward_item", sold_out.id)
    expect(response).to have_http_status(:unprocessable_content)
    expect(response.parsed_body).to include("code" => "too_many")
    # Asking again for one already saved still answers with it.
    ask(member, "promotion", upcoming.id)
    expect(response).to have_http_status(:created)
  end

  describe "a restock" do
    include ActiveJob::TestHelper

    let(:marketer) { staff_with_roles!("current-guam-marketing") }

    before { configure_test_clerk_jwks! }

    def restock(item, change)
      post "/api/v1/admin/reward_items/#{item.id}/restock",
           params: { change: change, reason: "shipment_received" }.to_json,
           headers: staff_headers(marketer).merge("Content-Type" => "application/json")
    end

    it "from 0 to more than 0 queues the Notify me send when members are waiting" do
      notify_interest!(member, sold_out)
      expect { restock(sold_out, 5) }.to have_enqueued_job(NotifyInterestSweepJob)
      expect(response).to have_http_status(:ok)

      quiet = shop_item!(slug: "spec-notify-nobody", stock: 0)
      expect { restock(quiet, 5) }.not_to have_enqueued_job(NotifyInterestSweepJob)
    end

    it "doesn't queue it when the stock stays at 0, and a queue failure never fails the restock" do
      notify_interest!(member, sold_out)
      emptied = shop_item!(slug: "spec-notify-emptied", stock: 3)
      notify_interest!(other, emptied)
      expect { restock(emptied, -3) }.not_to have_enqueued_job(NotifyInterestSweepJob)
      expect(emptied.reload.stock_qty).to eq(0)

      allow(NotifyInterestSweepJob).to receive(:perform_later).and_raise(StandardError, "queue down")
      restock(sold_out, 2)
      expect(response).to have_http_status(:ok)
      expect(sold_out.reload.stock_qty).to eq(2)
    end

    it "is queued by a stock edit on the item form too" do
      notify_interest!(member, sold_out)
      expect do
        patch "/api/v1/admin/reward_items/#{sold_out.id}",
              params: { reward_item: { stock_qty: 4,
                                       expected_updated_at: sold_out.reload.updated_at.utc.iso8601(6) } }.to_json,
              headers: staff_headers(marketer).merge("Content-Type" => "application/json")
      end.to have_enqueued_job(NotifyInterestSweepJob)
      expect(response).to have_http_status(:ok)
    end
  end

  it "needs a signed-in active member" do
    post "/api/v1/rewards/notify_interests", params: { target_type: "promotion", target_id: upcoming.id }.to_json,
                                             headers: json_headers
    expect(response).to have_http_status(:unauthorized)
  end

  it "says once in the app when the member was told" do
    interest = notify_interest!(member, upcoming)
    get "/api/v1/rewards/me", headers: headers_for(member)
    expect(response.parsed_body.dig("consumer", "notify_notice")).to be_nil

    travel_to(upcoming.starts_at + 1.minute) { NotifyMeSender.sweep! }
    get "/api/v1/rewards/me", headers: headers_for(member)
    notice = response.parsed_body.dig("consumer", "notify_notice")
    expect(notice).to eq("at" => interest.reload.notified_at.iso8601(6),
                         "text" => "“Spec Watch Party” has started. Open Drop to see it.")
    get "/api/v1/rewards/me", headers: headers_for(other)
    expect(response.parsed_body.dig("consumer", "notify_notice")).to be_nil
  end
end
