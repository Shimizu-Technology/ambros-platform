# JSON shapes for the Rewards shop, shared by the public catalog, the member's redemptions and the
# admin screens. Staff shapes carry a masked member reference only: never a phone, email or date of
# birth (spec §3a "No permission exposes a consumer's phone, email or bulk consumer lists").
module RewardShopPayload
  module_function

  # `publishable_media_ids`: the ids RewardItem.publishable_media_ids allows (looked up when nil).
  # An item whose attached asset is no longer publishable shows no photo at all: no URL and no
  # path fallback.
  def item(item, publishable_media_ids: nil)
    publishable_media_ids ||= RewardItem.publishable_media_ids([ item.media_id ])
    media_blocked = item.media_id.present? && !publishable_media_ids.include?(item.media_id)
    media_url = media_blocked ? nil : item.media&.resolved_url
    {
      id: item.slug,
      numeric_id: item.id,
      title: item.title,
      short_name: item.short_name,
      description: item.description,
      kind: item.kind,
      # The category's slug (stable across renames). The old string is only a fallback for a
      # record built without its category loaded.
      category: item.reward_category&.slug || item.category,
      also_in: item.also_in_reward_categories.sort_by { |c| [ c.sort_order, c.id ] }.map(&:slug),
      points_cost: item.points_cost,
      sizes: item.sizes,
      stock_qty: item.merch? ? item.stock_qty : nil,
      out_of_stock: item.out_of_stock?,
      per_member_limit: item.per_member_limit,
      draw_at: item.draw_at&.iso8601,
      is_new: item.is_new,
      on_ladder: item.on_ladder,
      image: {
        path: media_blocked ? nil : item.image_path,
        url: media_url,
        sizes: media_blocked ? nil : item.media&.public_sizes,
        # A blocked photo gives away nothing: no address and no description.
        alt: item.image_alt || (media_blocked ? nil : item.media&.alt_text) || item.title,
        framed: item.image_framed
      },
      raffle_notice: item.raffle_notice,
      official_rules_url: item.raffle? ? item.official_rules_url : nil,
      sase_amoe_instructions: item.raffle? ? item.sase_amoe_instructions : nil,
      entries_open: item.raffle? ? item.raffle_entries_open? : nil,
      # Why entries are closed: "draw_passed" (it's over) or "rules_required" (not launched yet).
      entries_closed_reason: item.raffle? ? item.raffle_entries_closed_reason : nil
    }
  end

  def store(store, window_minutes: nil)
    {
      id: store.slug,
      numeric_id: store.id,
      name: store.name,
      village: store.village,
      address: store.address,
      hours_text: store.hours_text,
      pickup_weekdays: store.pickup_weekdays,
      pickup_windows: window_minutes ? store.pickup_windows(window_minutes: window_minutes) : store.pickup_windows
    }
  end

  def pickup_windows
    RewardRedemption::PICKUP_WINDOWS.map do |id, (starts, ends, label)|
      { id: id, label: label, starts_hour: starts, ends_hour: ends }
    end
  end

  # The member's own view of a redemption.
  def consumer_redemption(redemption, publishable_media_ids: nil)
    item = redemption.reward_item
    publishable_media_ids ||= RewardItem.publishable_media_ids([ item.media_id ])
    # Same rule as the catalog: an attached asset that lost its clearance shows no photo at all.
    media_blocked = item.media_id.present? && !publishable_media_ids.include?(item.media_id)
    store = redemption.pickup_store
    {
      confirmation_code: redemption.confirmation_code,
      kind: redemption.kind,
      status: redemption.status,
      # Enough to show a pending pickup even after the item leaves the public catalog.
      item: { id: item.slug, title: item.title, short_name: item.short_name, kind: item.kind,
              points_cost: item.points_cost, image_path: media_blocked ? nil : item.image_path,
              # A chosen photo (media_id) is the photo now that the typed path is cleared, so a
              # pending pickup keeps showing it after the item leaves the catalog.
              image_url: media_blocked ? nil : item.media&.resolved_url,
              image_alt: item.image_alt || (media_blocked ? nil : item.media&.alt_text) || item.title },
      selected_size: redemption.selected_size,
      entries: redemption.entries,
      points_spent: redemption.points_spent,
      pickup_store: store && { id: store.slug, numeric_id: store.id, name: store.name, village: store.village,
                               address: store.address },
      pickup_date: redemption.pickup_date&.iso8601,
      pickup_window: redemption.pickup_window,
      pickup_window_label: redemption.window_label,
      pickup_window_starts_at: redemption.window_starts_at&.iso8601,
      pickup_window_ends_at: redemption.pickup_window_ends_at&.iso8601,
      expires_at: redemption.expires_at&.iso8601,
      cancelled_at: redemption.cancelled_at&.iso8601,
      expired_at: redemption.expired_at&.iso8601,
      # Slice R4: the member can change or cancel a waiting visit until its window starts.
      cancellable: redemption.member_changeable?,
      reschedulable: redemption.member_changeable?,
      visit_missed: redemption.pickup? && redemption.pending_pickup? && redemption.visit_missed?,
      # Slice D1: a drawing winner's free prize pickup.
      prize: redemption.prize?,
      created_at: redemption.created_at.iso8601
    }
  end

  # Slice D1: one of the member's own drawing wins, for the "You won" card. Only ever built from the
  # signed-in member's rows. Never the pool or anyone else's entries.
  def member_win(winner, at: Time.current)
    item = winner.reward_item
    pickup = winner.live_prize_pickup
    {
      id: winner.id,
      item_title: item.title,
      status: member_win_status(winner, pickup, at),
      drawn_at: winner.drawn_at.iso8601,
      claim_by: winner.claim_by.iso8601,
      pickup_code: pickup&.confirmation_code
    }
  end

  # choose_pickup: book a pickup now; booked: waiting at the store; collected; closed: the claim time
  # ran out with nothing booked (staff may draw someone else).
  def member_win_status(winner, pickup, at)
    return "collected" if pickup&.status == "fulfilled"
    return "booked" if pickup
    return "choose_pickup" if winner.claim_open?(at) && !winner.reward_item.drawing_called_off?

    "closed"
  end

  # An item's photo for the staff screens (slice R5: the Pickups list, the pick list and the desk).
  # The same rule as the catalog: a photo that lost its clearance shows nothing at all. `path` is an
  # older path-only photo, which the admin turns into the Current site's address.
  def staff_photo(item, publishable_media_ids: nil)
    publishable_media_ids ||= RewardItem.publishable_media_ids([ item.media_id ])
    blocked = item.media_id.present? && !publishable_media_ids.include?(item.media_id)
    {
      url: blocked ? nil : item.media&.resolved_url,
      path: blocked ? nil : item.image_path,
      alt: item.image_alt || (blocked ? nil : item.media&.alt_text) || item.title
    }
  end

  # Staff oversight view (current.redemptions). The member is a masked reference only.
  def staff_redemption(redemption, publishable_media_ids: nil)
    item = redemption.reward_item
    store = redemption.pickup_store
    {
      id: redemption.id,
      confirmation_code: redemption.confirmation_code,
      kind: redemption.kind,
      status: redemption.status,
      member_reference: redemption.masked_member_reference,
      item: { id: item.id, slug: item.slug, title: item.title,
              image: staff_photo(item, publishable_media_ids: publishable_media_ids) },
      selected_size: redemption.selected_size,
      entries: redemption.entries,
      points_spent: redemption.points_spent,
      pickup_store: store && { id: store.id, name: store.name },
      pickup_date: redemption.pickup_date&.iso8601,
      pickup_window: redemption.pickup_window,
      pickup_window_label: redemption.window_label,
      expires_at: redemption.expires_at&.iso8601,
      cancelled_at: redemption.cancelled_at&.iso8601,
      cancel_source: redemption.cancel_source,
      expired_at: redemption.expired_at&.iso8601,
      collected_at: redemption.id_checked_at&.iso8601,
      no_show_at: redemption.no_show_at&.iso8601,
      visit_missed_at: redemption.visit_missed_at&.iso8601,
      prize: redemption.prize?,
      # Internal only (the warehouse's "Sent to store" mark); never in a member's payload.
      dispatched_at: redemption.dispatched_at&.iso8601,
      created_at: redemption.created_at.iso8601
    }
  end

  # The pickup desk (p2.07, `pickup.fulfill`): only what the counter needs. The confirmation code,
  # item and size, store and window, a masked member reference, and the pickup's state (who
  # collected it and when). Never a phone, email, date of birth or points balance. Slice R5 adds the
  # item's photo (to match the item on the shelf) and when the warehouse sent it to the store.
  def desk_pickup(redemption, now: Time.current, publishable_media_ids: nil)
    store = redemption.pickup_store
    {
      id: redemption.id,
      confirmation_code: redemption.confirmation_code,
      status: redemption.status,
      member_reference: redemption.masked_member_reference,
      item_title: redemption.reward_item.title,
      # Slice D1: a drawing winner's prize (no points were spent).
      prize: redemption.prize?,
      item_image: staff_photo(redemption.reward_item, publishable_media_ids: publishable_media_ids),
      dispatched_at: redemption.dispatched_at&.iso8601,
      selected_size: redemption.selected_size,
      pickup_store: store && { id: store.id, name: store.name },
      pickup_date: redemption.pickup_date&.iso8601,
      pickup_window: redemption.pickup_window,
      pickup_window_label: redemption.window_label,
      pickup_window_ends_at: redemption.pickup_window_ends_at&.iso8601,
      window_over: redemption.window_over?(now),
      # Slice R4: staff marked the visit missed and its points are held (rebook or give them back).
      visit_missed_at: redemption.visit_missed_at&.iso8601,
      expires_at: redemption.expires_at&.iso8601,
      collected_at: redemption.id_checked_at&.iso8601,
      collected_by: redemption.status == "fulfilled" ? staff_name(redemption.id_checked_by_staff_user) : nil,
      no_show_at: redemption.no_show_at&.iso8601,
      no_show_by: redemption.status == "no_show" ? staff_name(redemption.no_show_by_staff_user) : nil,
      cancelled_at: redemption.cancelled_at&.iso8601,
      expired_at: redemption.expired_at&.iso8601
    }
  end

  def staff_name(staff)
    staff&.full_name.to_s.strip.presence || (staff ? "a staff member" : nil)
  end
end
