module Api
  module V1
    module Admin
      # The Overview's numbers (slice F0): one cheap request instead of fetching whole lists.
      #
      #   GET /api/v1/admin/overview
      #
      # `counts` holds only the numbers this person may see, each under the same scope as the
      # screen it links to, so a key is missing (not zero) when they can't see that list:
      #
      #   new_inquiries              inquiries (view), their islands
      #   assigned_to_me             inquiries (view), open ones (New or Assigned) given to this person, their islands
      #   new_applications           careers.applications (view), their islands
      #   pickups_today              pickup.fulfill (manage), pending pickups due today (Guam) at their stores
      #   photos_to_clear            media.rights (manage) and media.assets (view), finished photos not yet
      #                              cleared for the live site
      #   announcements_ending_soon  ambros.announcements (view), live ones ending within ENDING_SOON_DAYS
      #   low_stock_items            current.rewards_catalog (view), shown prize items with 1 to LOW_STOCK_AT left
      #   sold_out_items             current.rewards_catalog (view), shown prize items with none left
      #   events_to_review           current.events (manage), HåfaPass events still waiting for a decision, in
      #                              the window the This week queue shows (EventCandidatesController::RECENT_FROM)
      #   failed_alerts              Owner only: staff alert emails that failed, or never left the queue,
      #                              in the last week (NotificationDelivery.needing_attention)
      #   stale_invites              Owner only: invited staff who haven't signed in STALE_INVITE_DAYS after the
      #                              invite, or whose invite never went out
      #
      # `needs` (slice O1) holds the numbers for "Needs you now": only work this person can act on,
      # each counted over the islands where they can make changes (branch_ids_for(key, :manage)).
      # Someone who manages Guam and only views Saipan sees Saipan in `counts` (the tiles), never in
      # `needs`. A number counted the same way in both is counted once.
      #
      # Adding a number: one COUNT, gated on the permission that lets someone act on it, a key in
      # the admin's OverviewCountKey type, and a line in its NEEDS list (SectionOverviewView.tsx).
      # Slice M-Rights adds "photos waiting for approval" this way.
      #
      # One COUNT per number, no rows loaded, and the ability reads the assignments the sign-in
      # already loaded, so the query count is fixed whatever the data.
      class OverviewController < BaseController
        ENDING_SOON_DAYS = 7
        LOW_STOCK_AT = 5
        STALE_INVITE_DAYS = 3

        # Numbers kept per island, with the permission whose islands they follow.
        BRANCH_COUNTS = {
          new_inquiries: "inquiries",
          assigned_to_me: "inquiries",
          new_applications: "careers.applications",
          announcements_ending_soon: "ambros.announcements"
        }.freeze
        private_constant :BRANCH_COUNTS

        def show
          response.headers["Cache-Control"] = "no-store"
          render json: {
            counts: counts,
            needs: needs,
            ending_soon_days: ENDING_SOON_DAYS,
            low_stock_at: LOW_STOCK_AT
          }
        end

        private

        def counts
          out = {}
          BRANCH_COUNTS.each do |name, key|
            out[name] = branch_count(name, key, :view) if current_ability.can_any?(key, :view)
          end
          out[:pickups_today] = memo(:pickups_today) { pickups_today.count } if can_fulfill_pickups?
          out[:photos_to_clear] = memo(:photos_to_clear) { photos_to_clear.count } if can_clear_photos?
          if current_ability.can_any?("current.rewards_catalog", :view)
            out[:low_stock_items] = memo(:low_stock_items) { low_stock_items.count }
            out[:sold_out_items] = memo(:sold_out_items) { sold_out_items.count }
          end
          out[:events_to_review] = memo(:events_to_review) { events_to_review.count } if can_review_events?
          if current_ability.owner?
            # The Owner fixes who gets emails, so the Owner hears when one didn't go out (slice N1a).
            out[:failed_alerts] = NotificationDelivery.needing_attention.count
            # Only an Owner can resend an invite.
            out[:stale_invites] = memo(:stale_invites) { stale_invites.count }
          end
          out
        end

        # What "Needs you now" lists: the numbers this person can act on, over the islands where they
        # can make changes. Failed alert emails have their own warning, so they aren't here.
        def needs
          out = {}
          BRANCH_COUNTS.each do |name, key|
            out[name] = branch_count(name, key, :manage) if current_ability.can_any?(key, :manage)
          end
          out[:pickups_today] = memo(:pickups_today) { pickups_today.count } if can_fulfill_pickups?
          out[:photos_to_clear] = memo(:photos_to_clear) { photos_to_clear.count } if can_clear_photos?
          if current_ability.can_any?("current.rewards_catalog", :manage)
            out[:low_stock_items] = memo(:low_stock_items) { low_stock_items.count }
            out[:sold_out_items] = memo(:sold_out_items) { sold_out_items.count }
          end
          out[:events_to_review] = memo(:events_to_review) { events_to_review.count } if can_review_events?
          out[:stale_invites] = memo(:stale_invites) { stale_invites.count } if current_ability.owner?
          out
        end

        def branch_count(name, key, level)
          branch_ids = current_ability.branch_ids_for(key, level)
          memo([ name, branch_ids ]) do
            relation = branch_relation(name)
            (branch_ids.nil? ? relation : relation.where(branch_id: branch_ids)).count
          end
        end

        def branch_relation(name)
          case name
          when :new_inquiries then Inquiry.where(status: "new")
          when :assigned_to_me then assigned_to_me
          when :new_applications then JobApplication.where(status: "new")
          when :announcements_ending_soon then announcements_ending_soon
          end
        end

        # One COUNT per number per request, however many lists ask for it.
        def memo(cache_key)
          @counted ||= {}
          return @counted[cache_key] if @counted.key?(cache_key)

          @counted[cache_key] = yield
        end

        def can_fulfill_pickups?
          current_ability.can_any?("pickup.fulfill", :manage)
        end

        def can_review_events?
          current_ability.can_any?("current.events", :manage)
        end

        # Clearing happens in the media library, which needs media.assets (view); a custom role with
        # media.rights alone couldn't open the list the number points to.
        def can_clear_photos?
          current_ability.can?("media.rights", :manage) && current_ability.can?("media.assets", :view)
        end

        def pickups_today
          today = Time.current.in_time_zone(RewardRedemption::GUAM_TIMEZONE).to_date
          scope = current_ability.scope("pickup.fulfill", :manage)
          relation = RewardRedemption.where(kind: "pickup", status: "pending_pickup", pickup_date: today)
          scope.all ? relation : relation.where(pickup_store_id: scope.pickup_store_ids)
        end

        # MediaAsset#cleared_for_live? as SQL, over finished photos only.
        def photos_to_clear
          MediaAsset.ready.where(license_status: MediaAsset::UNSERVEABLE_PRODUCTION_LICENSE_STATUSES)
                    .or(MediaAsset.ready.where(needs_supplier_clearance: true))
        end

        def announcements_ending_soon
          now = Time.current
          Announcement.currently_live(now).where(ends_at: ..(now + ENDING_SOON_DAYS.days))
        end

        def assigned_to_me
          Inquiry.where(status: Inquiry::OPEN_STATUSES, assigned_to_staff_user_id: current_staff_user.id)
        end

        def low_stock_items
          RewardItem.active.where(kind: "merch").where(stock_qty: 1..LOW_STOCK_AT)
        end

        def sold_out_items
          RewardItem.active.where(kind: "merch").where(stock_qty: ..0)
        end

        def events_to_review
          ExternalEventSnapshot.candidates.where("starts_at IS NULL OR starts_at >= ?", EventCandidatesController::RECENT_FROM.call)
        end

        # The invite went out STALE_INVITE_DAYS ago and nobody has signed in with it, or the first
        # invite never reached Clerk (past the window it may still be on its way).
        def stale_invites
          pending = StaffUser.active.where(clerk_user_id: nil)
          pending.where(invited_at: ...STALE_INVITE_DAYS.days.ago)
                 .or(pending.invite_undelivered.where(created_at: ...StaffUser::INVITE_DELIVERY_WINDOW.ago))
        end
      end
    end
  end
end
