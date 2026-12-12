require "rails_helper"

# Slice N3 follow-up: the admin promotion and shop lists say how many members are waiting on
# "Notify me", and how many were told (and emailed) once the notice went out. Members, not rows, and
# only emails the email service accepted.
RSpec.describe "Admin Notify me counts", type: :request do
  let(:owner) { staff_with_roles!("owner") }
  let(:promotion) { create_promotion!(brands: [ promo_brand("spec-counts-lager") ], starts_at: 1.hour.from_now) }
  let(:quiet) { create_promotion!(brands: [ promo_brand("spec-counts-lager") ], slug: "spec-counts-quiet", starts_at: 2.hours.from_now) }
  let(:item) { shop_item!(slug: "spec-counts-hat", stock: 0) }

  before { configure_test_clerk_jwks! }

  def counts!(target, waiting:, told: 0, emailed: 0, cancelled: 0)
    rows = Array.new(waiting + told + cancelled) do
      @phone = (@phone || 200) + 1
      notify_interest!(create_active_member!(demo_phone(@phone)), target)
    end
    rows.first(told).each_with_index do |row, n|
      told!(row, email: n < emailed ? "delivered" : nil)
    end
    rows.last(cancelled).each { |row| row.update_columns(cancelled_at: Time.current, cancel_reason: "member") }
  end

  # email: the delivery's status, or nil for in-app only.
  def told!(row, email: nil)
    row.update_columns(notified_at: Time.current, channels: email ? %w[in_app email] : %w[in_app])
    return unless email

    NotificationDelivery.create!(alert_kind: "notify_me", subject_type: "NotifyInterest", subject_id: row.id,
                                 reference: row.public_reference).update_columns(status: email)
  end

  it "counts who's waiting and who was told on each promotion, in one list" do
    counts!(promotion, waiting: 2, told: 3, emailed: 1, cancelled: 1)
    quiet

    get "/api/v1/admin/promotions", headers: staff_headers(owner)
    expect(response).to have_http_status(:ok)
    rows = response.parsed_body["promotions"].index_by { |row| row["id"] }
    expect(rows[promotion.id]["notify_me"]).to eq("waiting" => 2, "told" => 3, "emailed" => 1)
    expect(rows[quiet.id]["notify_me"]).to eq("waiting" => 0, "told" => 0, "emailed" => 0)
  end

  it "counts an email only once the email service took it, and a member told twice once" do
    member = create_active_member!(demo_phone(240))
    first = notify_interest!(member, item)
    told!(first, email: "delivered")
    # Sold out again, asked again, told again.
    told!(notify_interest!(member, item), email: "delivered")
    %w[failed queued skipped].each_with_index do |status, n|
      told!(notify_interest!(create_active_member!(demo_phone(241 + n)), item), email: status)
    end

    expect(NotifyInterest.counts_for("reward_item", [ item.id ])[item.id]).to eq(waiting: 0, told: 4, emailed: 1)
  end

  it "hands back a frozen zero row for a target nobody asked about" do
    expect(NotifyInterest.counts_for("promotion", [ 0 ])[0]).to be_frozen
  end

  it "counts them on a promotion a save returns" do
    counts!(promotion, waiting: 1)

    patch "/api/v1/admin/promotions/#{promotion.id}", params: { promotion: { title: "Spec renamed" } }.to_json,
                                                      headers: staff_headers(owner).merge("Content-Type" => "application/json")
    expect(response).to have_http_status(:ok)
    expect(response.parsed_body.dig("promotion", "notify_me")).to eq("waiting" => 1, "told" => 0, "emailed" => 0)
  end

  it "counts who's waiting on a sold-out shop item, and who was told once it was back" do
    counts!(item, waiting: 1, told: 2, emailed: 2)

    get "/api/v1/admin/reward_items", headers: staff_headers(owner)
    expect(response).to have_http_status(:ok)
    row = response.parsed_body["reward_items"].find { |r| r["id"] == item.id }
    expect(row["notify_me"]).to eq("waiting" => 1, "told" => 2, "emailed" => 2)
  end
end
