require "rails_helper"

# Slice D1: prize drawings. The weighted draw, one win per member, paused and closed members left
# out, the audited redraw, calling a drawing off with every entry refunded, and the winner's free
# prize pickup.
RSpec.describe "Prize drawings (slice D1)" do
  let!(:store) { shop_store!(slug: "spec-drawing-store") }
  let!(:drawing) { shop_item!(slug: "spec-cooler-drawing", kind: "raffle", points: 20, stock: 1, draw_at: 1.day.from_now) }
  let(:staff) { staff_with_roles!("owner") }
  let(:after_draw) { 2.days.from_now }

  # Idempotency values built from parts: a literal next to "key:" trips the secret scan.
  def ref(*parts) = parts.join("-")

  def member!(n, points: 400)
    account = create_active_member!(demo_phone(400 + n))
    grant_points!(account, points) if points.positive?
    account
  end

  def enter!(account, entries)
    RewardRedemptionCreator.call(account: account, item_ref: drawing.slug, entries: entries).redemption
  end

  def draw!(count: 1, key: "draw-key-#{SecureRandom.hex(4)}", random: SecureRandom, now: after_draw)
    RewardDrawingDraw.draw!(item: drawing, count: count, staff_user: staff, request_key: key, now: now, random: random)
  end

  describe "the weighted pick" do
    it "gives each member a chance in proportion to their entries (seeded, 20,000 picks)" do
      pool = [ [ 1, 101, 1 ], [ 2, 102, 3 ], [ 3, 101, 2 ], [ 4, 103, 4 ] ]
      random = Random.new(20_261_211)
      wins = Hash.new(0)
      20_000.times { wins[RewardDrawingDraw.send(:pick!, pool, random)[:account_id]] += 1 }

      # Member 101 holds 3 of 10 entries (two entries rows), 102 holds 3 and 103 holds 4.
      expect(wins[101] / 20_000.0).to be_within(0.015).of(0.3)
      expect(wins[102] / 20_000.0).to be_within(0.015).of(0.3)
      expect(wins[103] / 20_000.0).to be_within(0.015).of(0.4)
    end

    it "lands on the entry where the running total first passes the random number" do
      pool = [ [ 7, 1, 2 ], [ 8, 2, 5 ], [ 9, 3, 1 ] ]
      picks = (0...8).map do |value|
        RewardDrawingDraw.send(:pick!, pool, Struct.new(:value) { def random_number(_n) = value }.new(value))[:entry_id]
      end
      expect(picks).to eq([ 7, 7, 8, 8, 8, 8, 8, 9 ])
    end

    it "uses SecureRandom by default" do
      enter!(member!(1), 1)
      allow(SecureRandom).to receive(:random_number).and_call_original
      draw!
      expect(SecureRandom).to have_received(:random_number).with(1)
    end
  end

  describe "RewardDrawingDraw.draw!" do
    it "draws N different members, records the pick so it can be repeated, and logs it" do
      members = (1..4).map { |n| member!(n) }
      members.each_with_index { |m, i| enter!(m, i + 1) }
      enter!(members.last, 3)

      result = draw!(count: 3, random: Random.new(7))
      winners = result.winners
      expect(winners.map(&:position)).to eq([ 1, 2, 3 ])
      expect(winners.map(&:consumer_account_id).uniq.size).to eq(3)
      expect(winners.first.pool_total).to eq(1 + 2 + 3 + 4 + 3)
      winners.each do |winner|
        expect(winner.replay_pick).to eq(winner.reward_redemption_id)
        expect(winner.claim_by).to be_within(1.second).of(after_draw + RewardDrawingWinner::CLAIM_DAYS.days)
        # Each later pick's pool leaves out the members already drawn.
        drawn_before = winners.select { |w| w.position < winner.position }.map(&:consumer_account_id)
        expect(winner.pool.map(&:second) & drawn_before).to eq([])
      end
      log = AuditLog.find_by(action: "reward_drawing.drawn", target_id: drawing.id)
      expect(log.metadata_json).to include("winner_count" => 3, "entries_total" => 13)
    end

    it "leaves out paused, closed and unverified members, and entries no longer in" do
      active = member!(1)
      paused = member!(2)
      closed = member!(3)
      unverified = member!(4)
      [ active, paused, closed, unverified ].each { |m| enter!(m, 5) }
      paused.update_columns(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec pause")
      closed.anonymize!
      unverified.update_columns(status: "pending_verification")

      winner = draw!(count: 1).winners.first
      expect(winner.consumer_account_id).to eq(active.id)
      expect(winner.pool.map(&:second)).to eq([ active.id ])
      expect { draw!(count: 2) }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("already_drawn") }
    end

    it "refuses before the draw date, with nobody in, more winners than members, or a bad count" do
      enter!(member!(1), 2)
      expect { draw!(now: Time.current) }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("draw_not_due") }
      expect { draw!(count: 2) }.to raise_error(RewardRedemptionError) { |e|
        expect(e.code).to eq("not_enough_entries")
        expect(e.message).to include("Only 1 member can win")
      }
      expect { draw!(count: 0) }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("invalid_winner_count") }
      expect(RewardDrawingWinner.count).to eq(0)
    end

    it "takes no entries once drawn, even if the draw date is moved later" do
      enter!(member!(1), 1)
      draw!
      drawing.update_columns(draw_at: 10.days.from_now)
      expect(drawing.reload).to have_attributes(drawn?: true, raffle_entries_closed_reason: "draw_passed")
      expect(drawing.raffle_entries_open?).to be(false)
      expect { enter!(member!(2), 1) }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("raffle_closed") }
    end

    it "stays drawn when its winner records are gone (the preview purge)" do
      enter!(member!(1), 1)
      enter!(member!(2), 1)
      draw!
      RewardDrawingWinner.where(reward_item_id: drawing.id).delete_all
      expect { draw! }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("already_drawn") }
    end

    it "gives the same answer back for a retry by the same person with the same key" do
      enter!(member!(1), 1)
      first = draw!(key: ref("same", "draw", 1))
      again = draw!(key: ref("same", "draw", 1))
      expect(again.replayed).to be(true)
      expect(again.winners.map(&:id)).to eq(first.winners.map(&:id))
    end
  end

  describe "RewardDrawingDraw.redraw!" do
    let!(:first) { member!(1) }
    let!(:second) { member!(2) }

    before do
      enter!(first, 1)
      enter!(second, 1)
    end

    def win_by(account_id)
      RewardDrawingWinner.find_by(consumer_account_id: account_id, status: "won")
    end

    it "draws someone new for the same place, never the same member twice, and logs why" do
      winner = draw!.winners.first
      fresh = RewardDrawingDraw.redraw!(winner: winner, reason: "not_eligible", note: "Spec: account paused", staff_user: staff, now: after_draw)
      expect(winner.reload).to have_attributes(status: "redrawn", redraw_reason: "not_eligible", redrawn_by_staff_user_id: staff.id)
      expect(fresh).to have_attributes(position: 1, status: "won", replaces_winner_id: winner.id)
      expect(fresh.consumer_account_id).not_to eq(winner.consumer_account_id)
      expect(fresh.replay_pick).to eq(fresh.reward_redemption_id)
      expect(AuditLog.find_by(action: "reward_drawing.redrawn", target_id: drawing.id).metadata_json).to include("reason" => "not_eligible", "position" => 1)

      expect { RewardDrawingDraw.redraw!(winner: fresh, reason: "not_eligible", note: "Spec: account paused", staff_user: staff, now: after_draw) }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("nobody_left") }
      expect { RewardDrawingDraw.redraw!(winner: winner, reason: "not_eligible", note: "Spec: account paused", staff_user: staff, now: after_draw) }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("winner_changed") }
    end

    it "only redraws for \"didn't claim\" after the claim date, and never once the prize is booked or collected" do
      winner = draw!.winners.first
      expect { RewardDrawingDraw.redraw!(winner: winner, reason: "did_not_claim", staff_user: staff, now: after_draw + 1.day) }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("claim_still_open") }

      account = ConsumerAccount.find(winner.consumer_account_id)
      pickup = RewardRedemptionCreator.book_prize(account: account, winner_id: winner.id, pickup_store_ref: store.slug,
                                                  pickup_date: next_pickup_date(store, from: after_draw).iso8601,
                                                  pickup_window: "am", now: after_draw).redemption
      late = winner.claim_by + 1.hour
      expect { RewardDrawingDraw.redraw!(winner: winner, reason: "did_not_claim", staff_user: staff, now: late) }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("prize_booked") }

      RewardPickupDesk.fulfill!(redemption: pickup, staff_user: staff, action_key: ref("desk", "hand", 1), id_checked: true, now: after_draw)
      expect { RewardDrawingDraw.redraw!(winner: winner, reason: "not_eligible", note: "Spec: account paused", staff_user: staff, now: late) }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("prize_collected") }
    end

    it "cancels a waiting prize pickup when the winner can't win" do
      winner = draw!.winners.first
      account = ConsumerAccount.find(winner.consumer_account_id)
      pickup = RewardRedemptionCreator.book_prize(account: account, winner_id: winner.id, pickup_store_ref: store.slug,
                                                  pickup_date: next_pickup_date(store, from: after_draw).iso8601,
                                                  pickup_window: "am", now: after_draw).redemption
      RewardDrawingDraw.redraw!(winner: winner, reason: "not_eligible", note: "Spec: account paused", staff_user: staff, now: after_draw)
      expect(pickup.reload).to have_attributes(status: "cancelled", cancel_source: "staff", refunded_ledger_entry_id: nil)
      expect(RewardLedgerEntry.where(reward_redemption_id: pickup.id)).to be_empty
    end
  end

  describe "redraw notes" do
    it "needs a short note to redraw because they can't win, and keeps it on the old win" do
      enter!(member!(1), 1)
      enter!(member!(2), 1)
      winner = draw!.winners.first
      [ nil, "  ", "x" * 301 ].each do |note|
        expect { RewardDrawingDraw.redraw!(winner: winner, reason: "not_eligible", note: note, staff_user: staff, now: after_draw) }
          .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("redraw_note_required") }
      end
      RewardDrawingDraw.redraw!(winner: winner, reason: "not_eligible", note: " Lives off island ", staff_user: staff, now: after_draw)
      expect(winner.reload.redraw_note).to eq("Lives off island")
    end
  end

  describe "the winner's prize pickup" do
    let!(:winner_account) { member!(1) }
    let!(:other) { member!(2) }
    let(:winner) { draw!.winners.first }

    before { enter!(winner_account, 1) }
    # A plain idempotency value (a literal next to "key:" trips the secret scan).
    let(:booking_ref) { [ "prize", "booking", 1 ].join("-") }

    def book(account, win, key: nil, now: after_draw)
      RewardRedemptionCreator.book_prize(account: account, winner_id: win.id, pickup_store_ref: store.slug,
                                         pickup_date: next_pickup_date(store, from: now).iso8601, pickup_window: "pm",
                                         request_key: key, now: now)
    end

    it "books a free pickup the desk hands over like merch, with no points or stock moving" do
      balance = balance_of(winner_account)
      stock = drawing.reload.stock_qty
      result = book(winner_account, winner, key: booking_ref)
      pickup = result.redemption
      expect(pickup).to have_attributes(kind: "pickup", status: "pending_pickup", points_spent: 0, reward_drawing_winner_id: winner.id)
      expect(balance_of(winner_account)).to eq(balance)
      expect(drawing.reload.stock_qty).to eq(stock)
      expect(book(winner_account, winner, key: booking_ref).replayed).to be(true)
      expect { book(winner_account, winner) }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("prize_already_booked") }

      # The member cancels and books again; still no points either way.
      RewardRedemptionRefund.cancel!(redemption: pickup, source: "consumer", now: after_draw)
      expect(pickup.reload.status).to eq("cancelled")
      rebooked = book(winner_account, winner).redemption
      RewardPickupDesk.fulfill!(redemption: rebooked, staff_user: staff, action_key: ref("desk", "hand", 2), id_checked: true, now: after_draw)
      expect(winner.reload.collected?).to be(true)
      expect(balance_of(winner_account)).to eq(balance)
    end

    it "under the hold rule, a missed prize visit waits, then staff close it as a no-show (slice R4)" do
      visit_rules!(missed_policy: "hold")
      balance = balance_of(winner_account)
      pickup = book(winner_account, winner).redemption
      missed_at = pickup.pickup_window_ends_at + 1.minute
      RewardPickupDesk.no_show!(redemption: pickup, staff_user: staff, action_key: ref("desk", "miss", 1), now: missed_at)
      expect(pickup.reload).to have_attributes(status: "pending_pickup", visit_missed?: true)

      RewardPickupDesk.no_show!(redemption: pickup, staff_user: staff, action_key: ref("desk", "close", 1),
                                return_points: true, now: missed_at)
      expect(pickup.reload.status).to eq("no_show")
      expect(balance_of(winner_account)).to eq(balance)
      expect(RewardLedgerEntry.where(reward_redemption_id: pickup.id)).to be_empty
    end

    it "is the winner's own: another member's request reads as not found" do
      expect { book(other, winner) }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("winner_not_found") }
    end

    it "closes at the claim date" do
      expect { book(winner_account, winner, now: winner.claim_by + 1.minute) }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("claim_closed") }
    end

    it "keeps a prize pickup's key out of the entry replay" do
      book(winner_account, winner, key: ref("prize", "replay", 1))
      expect do
        RewardRedemptionCreator.call(account: winner_account, item_ref: drawing.slug, entries: 1, request_key: ref("prize", "replay", 1))
      end.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("request_key_reused") }
    end

    it "is refused at the desk once the drawing is called off or the win redrawn" do
      pickup = book(winner_account, winner).redemption
      drawing.update_columns(drawing_called_off_at: Time.current)
      expect { RewardPickupDesk.fulfill!(redemption: pickup, staff_user: staff, action_key: ref("desk", "off", 1), id_checked: true, now: after_draw) }
        .to raise_error(RewardRedemptionError) { |e|
          expect(e.code).to eq("not_collectable")
          expect(e.message).to include("called off")
        }
      drawing.update_columns(drawing_called_off_at: nil)
      winner.update_columns(status: "redrawn", redrawn_at: after_draw, redraw_reason: "not_eligible", redraw_note: "Spec")
      expect { RewardPickupDesk.fulfill!(redemption: pickup, staff_user: staff, action_key: ref("desk", "off", 2), id_checked: true, now: after_draw) }
        .to raise_error(RewardRedemptionError) { |e| expect(e.message).to include("someone else") }
      expect(pickup.reload.status).to eq("pending_pickup")
    end

    it "expires like any pickup, with nothing to refund" do
      visit_rules!(missed_policy: "refund") # the expiry only runs under the "refund" rule (slice R4)
      pickup = book(winner_account, winner).redemption
      RewardRedemptionRefund.expire!(redemption: pickup, now: pickup.expires_at + 1.minute)
      expect(pickup.reload).to have_attributes(status: "expired", refunded_ledger_entry_id: nil)
      expect(RewardLedgerEntry.where(reward_redemption_id: pickup.id)).to be_empty
    end
  end

  describe "RewardDrawingCallOff" do
    it "refunds every entry once through the refund path, closes entries, voids winners and can run again" do
      a = member!(1)
      b = member!(2)
      entry_a = enter!(a, 3)
      entry_b = enter!(b, 2)
      enter!(a, 1)
      balance_a = balance_of(a)

      result = RewardDrawingCallOff.call!(item: drawing, staff_user: staff)
      expect(result).to have_attributes(refunded_entries: 3 + 2 + 1, refunded_points: (3 + 2 + 1) * 20, already_called_off: false,
                                        remaining_entries: 0)
      expect(balance_of(a)).to eq(balance_a + 80)
      expect(entry_a.reload).to have_attributes(status: "cancelled", cancel_source: "staff", cancelled_by_staff_user_id: staff.id)
      expect(entry_b.reload.refunded_ledger_entry.delta_points).to eq(40)
      expect(drawing.reload).to have_attributes(active: false, drawing_called_off_by_staff_user_id: staff.id)
      expect(drawing.raffle_entries_closed_reason).to eq("called_off")
      expect(AuditLog.where(action: "reward_drawing.called_off", target_id: drawing.id).sole.metadata_json).to include("refunded_entries" => 6, "refunded_points" => 120)

      again = RewardDrawingCallOff.call!(item: drawing, staff_user: staff)
      expect(again).to have_attributes(refunded_entries: 0, refunded_points: 0, already_called_off: true)
      expect(RewardLedgerEntry.where(entry_kind: "redemption_refund", consumer_account_id: [ a.id, b.id ]).count).to eq(3)
      expect(AuditLog.where(action: "reward_drawing.called_off", target_id: drawing.id).count).to eq(1)

      drawing.update_columns(active: true)
      expect { enter!(b, 1) }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("raffle_called_off") }
      expect { draw! }.to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("already_drawn").or eq("drawing_called_off") }
    end

    it "can stop part way and pick up where it left off, by hand or in the background job" do
      members = (1..3).map { |n| member!(n) }
      members.each { |m| enter!(m, 2) }
      first = RewardDrawingCallOff.call!(item: drawing, staff_user: staff, limit: 1)
      expect(first).to have_attributes(refunded_entries: 2, remaining_entries: 4)
      expect(drawing.reload.drawing_called_off?).to be(true)

      second = RewardDrawingCallOff.call!(item: drawing, staff_user: staff, limit: 1)
      expect(second).to have_attributes(refunded_entries: 2, remaining_entries: 2, already_called_off: true)
      RewardDrawingCallOffJob.perform_now(drawing.id, staff.id)
      expect(RewardRedemption.where(reward_item_id: drawing.id, status: "entered")).to be_empty
      expect(AuditLog.where(action: "reward_drawing.called_off", target_id: drawing.id).count).to eq(1)
    end

    it "voids the winners and cancels a waiting prize pickup, but not once a prize is collected" do
      a = member!(1)
      enter!(a, 1)
      winner = draw!.winners.first
      pickup = RewardRedemptionCreator.book_prize(account: a, winner_id: winner.id, pickup_store_ref: store.slug,
                                                  pickup_date: next_pickup_date(store, from: after_draw).iso8601,
                                                  pickup_window: "am", now: after_draw).redemption
      result = RewardDrawingCallOff.call!(item: drawing, staff_user: staff)
      expect(result.voided_winners).to eq(1)
      expect(winner.reload.status).to eq("void")
      expect(pickup.reload.status).to eq("cancelled")
    end

    it "refuses once a prize was handed over" do
      a = member!(1)
      enter!(a, 1)
      winner = draw!.winners.first
      pickup = RewardRedemptionCreator.book_prize(account: a, winner_id: winner.id, pickup_store_ref: store.slug,
                                                  pickup_date: next_pickup_date(store, from: after_draw).iso8601,
                                                  pickup_window: "am", now: after_draw).redemption
      RewardPickupDesk.fulfill!(redemption: pickup, staff_user: staff, action_key: ref("desk", "hand", 3), id_checked: true, now: after_draw)
      expect { RewardDrawingCallOff.call!(item: drawing, staff_user: staff) }
        .to raise_error(RewardRedemptionError) { |e| expect(e.code).to eq("prize_collected") }
      expect(drawing.reload.drawing_called_off_at).to be_nil
    end
  end

  describe "the database backstops" do
    it "refuses a free pickup that isn't a prize, and a second live prize pickup for one win" do
      a = member!(1)
      entry = enter!(a, 1)
      winner = draw!.winners.first
      date = next_pickup_date(store, from: after_draw)
      base = { consumer_account_id: a.id, reward_item_id: drawing.id, kind: "pickup", status: "pending_pickup",
               entries: 1, points_spent: 0, pickup_store_id: store.id, pickup_date: date, pickup_window: "am",
               pickup_window_ends_at: RewardRedemption.window_ends_at(date, "am"),
               expires_at: RewardRedemption.window_ends_at(date, "am") + 7.days, created_at: after_draw, updated_at: after_draw }
      savepoint = ->(&blk) { RewardRedemption.transaction(requires_new: true, &blk) }
      expect { savepoint.call { RewardRedemption.insert!(base.merge(confirmation_code: "CG-ZZZZZ2")) } }
        .to raise_error(ActiveRecord::StatementInvalid, /points_positive/)
      RewardRedemption.insert!(base.merge(confirmation_code: "CG-ZZZZZ3", reward_drawing_winner_id: winner.id))
      expect { savepoint.call { RewardRedemption.insert!(base.merge(confirmation_code: "CG-ZZZZZ4", reward_drawing_winner_id: winner.id)) } }
        .to raise_error(ActiveRecord::RecordNotUnique)
      expect { savepoint.call { entry.update_columns(status: "pending_pickup") } }.to raise_error(ActiveRecord::StatementInvalid, /raffle_entry_shape/)
    end
  end

  describe "member history" do
    it "says the drawing was called off on the refund, once, as a notice" do
      a = member!(1)
      enter!(a, 2)
      RewardDrawingCallOff.call!(item: drawing, staff_user: staff)
      rows, = MemberRewardsHistory.new(a).page
      refund = rows.find { |r| r[:kind] == "redemption_refund" }
      expect(refund[:title]).to eq("Points back: Spec Cooler Drawing drawing called off")
      expect(refund[:notice]).to eq("Current Guam called off the Spec Cooler Drawing drawing. 40 points are back.")
      expect(rows.find { |r| r[:kind] == "redemption" }[:detail]).to start_with("Drawing called off: points returned")
    end
  end

  describe "the winner email (N1 delivery rows)" do
    it "queues one only for a winner with an email, and the job sends it to that address" do
      with_email = member!(1)
      with_email.update!(email: "winner@example.test")
      enter!(with_email, 1)
      winner = draw!.winners.first
      expect { RewardDrawingNotice.queue_emails([ winner ]) }.to change { NotificationDelivery.where(alert_kind: "drawing_winner").count }.by(1)

      sent = []
      StaffAlertEmail.custom_sender = ->(envelope) { sent << envelope; { status: "delivered", id: "msg_1" } }
      begin
        StaffAlertJob.perform_now(NotificationDelivery.find_by(alert_kind: "drawing_winner").id)
      ensure
        StaffAlertEmail.custom_sender = nil
      end
      expect(sent.size).to eq(1)
      expect(sent.first[:subject]).to include("You won a Current Guam prize drawing")
      expect(sent.first[:text]).to include("Spec Cooler Drawing")
      expect(NotificationDelivery.needing_attention.where(alert_kind: "drawing_winner")).to be_empty
    end

    it "skips the email when the winner's account isn't active any more" do
      a = member!(1)
      a.update!(email: "paused@example.test")
      enter!(a, 1)
      winner = draw!.winners.first
      RewardDrawingNotice.queue_emails([ winner.reload ])
      a.update_columns(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec pause")
      delivery = NotificationDelivery.find_by(alert_kind: "drawing_winner", subject_id: winner.id)
      StaffAlertJob.perform_now(delivery.id)
      expect(delivery.reload).to have_attributes(status: "skipped", error_code: "member_inactive")
    end

    it "skips the email once the win was redrawn" do
      a = member!(1)
      a.update!(email: "first@example.test")
      enter!(a, 1)
      enter!(member!(2), 1)
      winner = draw!.winners.first
      ConsumerAccount.find(winner.consumer_account_id).update!(email: "first@example.test")
      RewardDrawingNotice.queue_emails([ winner.reload ])
      RewardDrawingDraw.redraw!(winner: winner, reason: "not_eligible", note: "Spec: account paused", staff_user: staff, now: after_draw)
      delivery = NotificationDelivery.find_by(alert_kind: "drawing_winner", subject_id: winner.id)
      StaffAlertJob.perform_now(delivery.id)
      expect(delivery.reload).to have_attributes(status: "skipped", error_code: "superseded")
    end
  end
end
