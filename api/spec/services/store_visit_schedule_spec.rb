require "rails_helper"

# Slice R4: the visit windows cut from a store's pickup hours, and when each can be booked, in Guam
# time. Synthetic store only.
RSpec.describe StoreVisitSchedule do
  let(:guam) { ActiveSupport::TimeZone["Pacific/Guam"] }
  let(:store) { shop_store!(slug: "spec-visit-store") }
  # Nothing configured: today's behavior (from tomorrow, 21 days ahead, no lead time).
  let(:defaults) { StoreVisitRules.new(*StoreVisitRules::DEFAULTS.values) }
  # The owner turns on same-day booking with a one-hour lead and 14 days ahead.
  let(:same_day) { StoreVisitRules.new(120, 14, true, 60, "refund") }

  def at(date, hour, minute = 0) = guam.local(date.year, date.month, date.day, hour, minute)
  def schedule(now, rules: defaults) = described_class.new(store.reload, rules: rules, at: now)
  def ids(windows) = windows.map(&:id)

  describe ".windows_for" do
    it "keeps the original windows and ids with the default two hours" do
      windows = described_class.windows_for(store, 120)
      expect(ids(windows)).to eq(%w[am mid pm])
      expect(windows.map(&:label)).to eq([ "10 AM – 12 PM", "1 – 3 PM", "4 – 6 PM" ])
    end

    it "cuts longer hours into windows of the set length, merging a short tail into the one before" do
      store.update!(pickup_slots: [ { "start" => "09:00", "end" => "13:30" }, { "start" => "14:00", "end" => "16:30" },
                                    { "start" => "17:00", "end" => "18:00" } ])
      expect(described_class.windows_for(store, 120).map(&:label))
        .to eq([ "9 – 11 AM", "11 AM – 1:30 PM", "2 – 4:30 PM", "5 – 6 PM" ])
      expect(described_class.windows_for(store, 90).map(&:label))
        .to eq([ "9 – 10:30 AM", "10:30 AM – 12 PM", "12 – 1:30 PM", "2 – 3:30 PM", "3:30 – 4:30 PM", "5 – 6 PM" ])
    end
  end

  describe "#check!" do
    let(:today) { Date.new(2027, 1, 12) } # a Tuesday

    it "by default books as today: from tomorrow through 21 days, never today, with no lead time" do
      plan = schedule(at(today, 23, 59))
      expect(plan.check!(today + 1, "am").id).to eq("am") # ten hours away: no lead time applies
      expect(plan.check!(today + 21, "pm").id).to eq("pm")
      [ today, today + 22 ].each do |date|
        expect { plan.check!(date, "pm") }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_pickup_day") }
      end
    end

    it "with same-day booking on, allows today's windows that start at least the lead time away" do
      plan = schedule(at(today, 9, 0), rules: same_day)
      expect(plan.check!(today, "am").id).to eq("am") # 10 AM is exactly 1 hour away
      expect { schedule(at(today, 9, 1), rules: same_day).check!(today, "am") }
        .to raise_error(RewardRedemptionError) { |e| expect([ e.code, e.message ]).to eq([ "visit_too_soon", "Pickup times need to start at least 1 hour from now. Pick a later one." ]) }
      expect(schedule(at(today, 9, 1), rules: same_day).check!(today, "mid").id).to eq("mid")
    end

    it "lets staff pick any window that hasn't ended, today included, whatever the member rules" do
      expect(schedule(at(today, 11, 59)).check!(today, "am", staff: true).id).to eq("am")
      expect { schedule(at(today, 12, 0)).check!(today, "am", staff: true) }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("visit_too_soon") }
    end

    it "books from today through days_ahead, never yesterday or later" do
      plan = schedule(at(today, 8), rules: same_day)
      expect(plan.check!(today + 14, "pm").id).to eq("pm")
      [ today - 1, today + 15, nil ].each do |date|
        expect { plan.check!(date, "pm") }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_pickup_day") }
      end
      expect { schedule(at(today, 8), rules: StoreVisitRules.new(120, 3, true, 60, "hold")).check!(today + 4, "pm") }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_pickup_day") }
    end

    it "refuses a closed date and a day the store takes no pickups" do
      store.update!(closed_dates: [ (today + 2).iso8601 ], pickup_weekdays: [ 1, 2, 3, 4, 5 ])
      plan = schedule(at(today, 8))
      expect { plan.check!(today + 2, "am") }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_pickup_day") }
      sunday = (today..today + 7).find(&:sunday?)
      expect { plan.check!(sunday, "am") }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_pickup_day") }
      expect(plan.check!(today + 1, "am").id).to eq("am")
    end

    it "refuses a window the store doesn't have at the current length" do
      plan = schedule(at(today, 8), rules: StoreVisitRules.new(60, 14, false, 0, "refund"))
      expect { plan.check!(today + 1, "am") }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_pickup_window") }
      expect(plan.check!(today + 1, "1000-1100").label).to eq("10 – 11 AM")
    end

    it "reads 'today' in Guam: late on a Guam evening (still the morning before in UTC) the next Guam day is tomorrow" do
      late = at(today, 23, 30)
      expect(late.utc.to_date).to eq(today) # 13:30 UTC, the same calendar day
      expect { schedule(late).check!(today, "pm") }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_pickup_day") } # by default
      plan = schedule(late, rules: same_day)
      expect(plan.today).to eq(today)
      expect { plan.check!(today, "pm") }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("visit_too_soon") }
      expect(plan.check!(today + 1, "am").id).to eq("am")

      # 00:30 in Guam is 14:30 UTC the day before: Guam's date has already moved on.
      after_midnight = at(today + 1, 0, 30)
      expect(after_midnight.utc.to_date).to eq(today)
      expect(schedule(after_midnight).today).to eq(today + 1)
      expect(schedule(after_midnight).check!(today + 2, "am").id).to eq("am")
      expect { schedule(after_midnight).check!(today + 1, "pm") } # Guam's today: not bookable by default
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_pickup_day") }
      expect { schedule(after_midnight, rules: same_day).check!(today, "pm") }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_pickup_day") }
    end
  end

  describe "#days" do
    let(:today) { Date.new(2027, 1, 12) }

    it "lists open pickup days with each window's state, and booked counts and capacity for staff" do
      store.update!(pickup_weekdays: [ 2, 3 ], closed_dates: [ (today + 1).iso8601 ], visit_window_capacity: 1)
      member = create_active_member!(demo_phone(71))
      item = shop_item!(slug: "spec-visit-days-hat", points: 10, stock: 5)
      grant_points!(member, 50)
      RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                   pickup_date: (today + 7).iso8601, pickup_window: "mid", now: at(today, 8))

      days = schedule(at(today, 10, 30), rules: same_day).days
      expect(days.pluck(:date)).to eq([ today, today + 7, today + 8, today + 14 ].map(&:iso8601))
      expect(days.first[:windows].map { |w| [ w[:id], w[:open], w[:reason] ] })
        .to eq([ [ "am", false, "too_soon" ], [ "mid", true, nil ], [ "pm", true, nil ] ])
      expect(days.second[:windows].find { |w| w[:id] == "mid" }).to eq(id: "mid", label: "1 – 3 PM", open: false, reason: "full")
      expect(days.first[:windows].first.keys).not_to include(:booked, :capacity)

      staff = schedule(at(today, 10, 30), rules: same_day).days(staff: true)
      expect(schedule(at(today, 10, 30)).days.first[:date]).to eq((today + 7).iso8601) # by default: not today
      expect(staff.first[:windows].first).to include(id: "am", open: true, booked: 0, capacity: 1) # not ended yet
      expect(staff.second[:windows].find { |w| w[:id] == "mid" }).to include(booked: 1, capacity: 1, reason: "full")
    end
  end

  describe "#day" do
    let(:today) { Date.new(2027, 1, 12) }

    it "shows a closed or past day's windows to the desk, closed or ended, with what was booked" do
      store.update!(closed_dates: [ (today + 1).iso8601 ])
      closed = schedule(at(today, 8)).day(today + 1)
      expect(closed[:windows].map { |w| [ w[:id], w[:reason], w[:booked] ] })
        .to eq([ [ "am", "closed", 0 ], [ "mid", "closed", 0 ], [ "pm", "closed", 0 ] ])
      expect(schedule(at(today, 8)).day(today - 1)[:windows].map { |w| w[:reason] }).to eq(%w[ended ended ended])
    end
  end

  describe "#reserve!" do
    let(:today) { Time.current.in_time_zone("Pacific/Guam").to_date + 2 }

    it "refuses a full window, counts overlapping windows booked under another length, and never counts the visit itself" do
      store.update!(visit_window_capacity: 1)
      member = create_active_member!(demo_phone(72))
      item = shop_item!(slug: "spec-visit-reserve-hat", points: 10, stock: 5)
      grant_points!(member, 50)
      booked = RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                            pickup_date: today.iso8601, pickup_window: "am").redemption
      plan = schedule(Time.current)
      ActiveRecord::Base.transaction do
        expect { plan.reserve!(today, "am") }.to raise_error(RewardRedemptionError) { |e| expect([ e.code, e.status ]).to eq([ "visit_window_full", :conflict ]) }
      end
      ActiveRecord::Base.transaction { expect { plan.reserve!(today, "am", except_id: booked.id) }.not_to raise_error }
      ActiveRecord::Base.transaction { expect { plan.reserve!(today, "mid") }.not_to raise_error }

      hour_plan = schedule(Time.current, rules: StoreVisitRules.new(60, 14, false, 0, "refund"))
      ActiveRecord::Base.transaction do
        expect { hour_plan.reserve!(today, "1100-1200") }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("visit_window_full") }
      end
    end
  end
end
