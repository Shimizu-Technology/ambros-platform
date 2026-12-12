require "rails_helper"

# Slice TB-dash: the optional daily points limit (SiteSetting#rewards_daily_points_cap). Blank
# changes nothing; set, a redemption that would take the member's spending for the Guam day past it
# is refused with a plain message and spends nothing. Points that went back don't count.
RSpec.describe "RewardRedemptionCreator daily points limit" do
  let(:store) { shop_store!(slug: "spec-cap-store") }
  let(:hat) { shop_item!(slug: "spec-cap-hat", points: 400, stock: 20) }
  let(:drawing) do
    shop_item!(slug: "spec-cap-draw", kind: "raffle", points: 100, stock: 1, draw_at: 20.days.from_now)
  end
  let(:member) { create_active_member!(demo_phone(91)) }

  before { grant_points!(member, 1000) && grant_points!(member, 1000) && grant_points!(member, 1000) }

  def set_cap(points)
    SiteSetting.current.update!(rewards_daily_points_cap: points)
  end

  def book(at: Time.current)
    RewardRedemptionCreator.call(account: member, item_ref: hat.slug, pickup_store_ref: store.slug,
                                 pickup_date: next_pickup_date(store, from: at).iso8601, pickup_window: "am", now: at)
  end

  def refusal(&block)
    block.call
    nil
  rescue RewardRedemptionError => e
    e
  end

  it "changes nothing while the limit is blank (the default)" do
    expect(SiteSetting.current.rewards_daily_points_cap).to be_nil
    5.times { book }
    expect(balance_of(member)).to eq(3000 - 5 * 400)
  end

  it "refuses the redemption that would pass the limit, says what's left, and spends nothing" do
    set_cap(1200)
    2.times { book }
    error = refusal { book }
    expect(error).to be_nil # 1,200 exactly is allowed
    error = refusal { book }
    expect(error.code).to eq("daily_points_limit")
    expect(error.status).to eq(:unprocessable_content)
    expect(error.message).to eq("You can use up to 1,200 points a day. You've used them all today. Try again tomorrow. " \
                                "Your points weren't used.")
    expect(balance_of(member)).to eq(3000 - 1200)
    expect(RewardRedemption.where(consumer_account_id: member.id).count).to eq(3)
  end

  it "says how many points are left when some are" do
    set_cap(1000)
    2.times { book }
    error = refusal { book }
    expect(error.message).to eq("You can use up to 1,000 points a day. You have 200 left today. Your points weren't used.")
  end

  it "counts raffle entries, and leaves out pickups whose points went back" do
    set_cap(900)
    first = book
    RewardRedemptionRefund.cancel!(redemption: first.redemption, source: "consumer")
    book
    book
    error = refusal do
      RewardRedemptionCreator.call(account: member, item_ref: drawing.slug, entries: 2)
    end
    expect(error&.code).to eq("daily_points_limit")
    RewardRedemptionCreator.call(account: member, item_ref: drawing.slug, entries: 1)
    expect(balance_of(member)).to eq(3000 - 900)
  end

  it "starts again at midnight Guam time" do
    set_cap(400)
    guam_midnight = (Time.current.in_time_zone("Pacific/Guam") + 1.day).beginning_of_day
    book(at: guam_midnight - 1.minute)
    expect(refusal { book(at: guam_midnight - 30.seconds) }&.code).to eq("daily_points_limit")
    expect(refusal { book(at: guam_midnight + 1.second) }).to be_nil
  end
end
