# A refused Rewards shop redemption or cancel, rendered as { error, code, message } with its HTTP
# status. Messages never echo an email address.
class RewardRedemptionError < StandardError
  REFUSALS = {
    item_not_found: [ :not_found, "not_found", "That item isn't in the Rewards shop." ],
    item_unavailable: [ :unprocessable_content, "item_unavailable", "That item isn't available right now." ],
    out_of_stock: [ :conflict, "out_of_stock", "That item is out of stock." ],
    insufficient_points: [ :unprocessable_content, "insufficient_points", "You don't have enough points for that yet." ],
    per_member_limit: [ :conflict, "per_member_limit", "You've already redeemed the most this item allows per member." ],
    # The optional daily limit; the creator sends the limit and what's left in its message.
    daily_points_limit: [ :unprocessable_content, "daily_points_limit", "You've reached today's points limit. Try again tomorrow." ],
    size_required: [ :unprocessable_content, "size_required", "Pick a size." ],
    invalid_pickup_store: [ :unprocessable_content, "invalid_pickup_store", "Pick one of the pickup stores." ],
    invalid_pickup_day: [ :unprocessable_content, "invalid_pickup_day", "Pick a pickup day that store is open for pickups." ],
    invalid_pickup_window: [ :unprocessable_content, "invalid_pickup_window", "Pick one of the pickup times." ],
    # Slice R4: dated store visits. visit_too_soon carries the lead time in its message.
    visit_too_soon: [ :unprocessable_content, "visit_too_soon", "That pickup time starts too soon. Pick a later one." ],
    visit_window_full: [ :conflict, "visit_window_full", "That pickup time just filled up. Pick another time." ],
    visit_started: [ :conflict, "visit_started",
                     "Your pickup time has already started, so it can't be changed or cancelled here. Ask the store." ],
    raffle_rules_required: [ :unprocessable_content, "raffle_rules_required",
                             "Drawing entries open once the official rules and free-entry (AMOE) method are published." ],
    raffle_closed: [ :unprocessable_content, "raffle_closed", "This draw has closed." ],
    item_changed: [ :conflict, "item_changed", "This item changed since you opened it. Refresh and try again." ],
    price_changed: [ :conflict, "price_changed", "The points price changed since you confirmed. Check the new price." ],
    request_key_reused: [ :conflict, "request_key_reused", "That request was already used for a different item." ],
    invalid_request_key: [ :unprocessable_content, "validation_failed", "The request key is malformed." ],
    invalid_entries: [ :unprocessable_content, "invalid_entries", "Enter between 1 and 10 entries." ],
    invalid_email: [ :unprocessable_content, "validation_failed", "Enter a valid email address or leave it blank." ],
    redemption_not_found: [ :not_found, "not_found", "We couldn't find that pickup." ],
    not_pending: [ :conflict, "redemption_not_pending", "This pickup was already cancelled, expired or picked up." ],
    not_cancellable: [ :unprocessable_content, "not_cancellable", "Drawing entries can't be cancelled." ],
    # The pickup desk (p2.07). already_collected and the closed states carry a more specific
    # message (who collected it and when) from RewardPickupDesk. wrong_store never names the store.
    already_collected: [ :conflict, "already_collected", "This pickup was already collected." ],
    not_collectable: [ :unprocessable_content, "not_collectable",
                       "This pickup can't be handed over: it was cancelled, expired or marked as a no-show, and the points went back to the member." ],
    id_check_required: [ :unprocessable_content, "id_check_required",
                         "Tick the box to confirm you checked a photo ID and they are 21 or older." ],
    window_not_over: [ :unprocessable_content, "window_not_over",
                       "Their pickup time hasn't ended yet. Wait until it ends, or confirm the early no-show." ],
    wrong_store: [ :forbidden, "wrong_store", "This pickup is for another store." ],
    action_key_reused: [ :conflict, "request_key_reused", "That request was already used for a different action. Refresh and try again." ],
    lookup_limited: [ :too_many_requests, "rate_limited", "Too many member lookups in a short time. Wait a few minutes, or search by pickup code." ],
    invalid_phone: [ :unprocessable_content, "invalid_phone", "Type the member's whole phone number, with the area code." ],
    # Prize drawings (slice D1): the draw, redraw and call-off (staff), and a winner's prize pickup.
    raffle_called_off: [ :unprocessable_content, "raffle_closed", "This drawing was called off. Everyone's points went back." ],
    drawing_not_found: [ :not_found, "not_found", "We couldn't find that prize drawing." ],
    draw_not_due: [ :unprocessable_content, "draw_not_due", "It isn't the draw date yet." ],
    already_drawn: [ :conflict, "already_drawn", "Winners were already drawn for this drawing. Refresh to see them." ],
    invalid_winner_count: [ :unprocessable_content, "invalid_winner_count",
                            "Pick how many winners to draw, from 1 to #{RewardDrawingWinner::MAX_WINNERS}." ],
    not_enough_entries: [ :unprocessable_content, "not_enough_entries", "There aren't enough members in this drawing to draw that many winners." ],
    drawing_called_off: [ :conflict, "drawing_called_off", "This drawing was called off. Refresh to see it." ],
    winner_not_found: [ :not_found, "not_found", "We couldn't find that winner." ],
    winner_changed: [ :conflict, "winner_changed", "This winner was already redrawn, or the drawing was called off. Refresh to see the latest." ],
    invalid_redraw_reason: [ :unprocessable_content, "invalid_redraw_reason", "Pick why you're drawing someone else." ],
    claim_still_open: [ :unprocessable_content, "claim_still_open", "They still have time to claim it." ],
    prize_booked: [ :conflict, "prize_booked",
                    "They've booked a pickup for this prize. Wait for it, or redraw because they can't win." ],
    prize_collected: [ :conflict, "prize_collected", "This prize was already picked up." ],
    drawing_busy: [ :conflict, "drawing_busy", "A member in this drawing is busy for a moment. Try again." ],
    redraw_note_required: [ :unprocessable_content, "redraw_note_required",
                            "Say in a few words why they can't win (up to 300 characters)." ],
    nobody_left: [ :unprocessable_content, "nobody_left", "Nobody else can win: every other member was drawn already, or is paused or closed." ],
    claim_closed: [ :unprocessable_content, "claim_closed", "The time to claim this prize has ended." ],
    prize_already_booked: [ :conflict, "prize_already_booked", "Your prize pickup is already booked." ]
  }.freeze

  attr_reader :status, :error, :code

  # `message` replaces the default sentence with a more specific one (never personal data).
  def initialize(code, message: nil)
    @code = code.to_s
    @status, @error, default_message = REFUSALS.fetch(code.to_sym)
    super(message || default_message)
  end

  def as_json(*)
    { error: error, code: code, message: message }
  end
end
