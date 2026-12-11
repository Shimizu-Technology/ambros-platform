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

        def show
          response.headers["Cache-Control"] = "no-store"
          render json: {
            counts: counts,
            ending_soon_days: ENDING_SOON_DAYS,
            low_stock_at: LOW_STOCK_AT
          }
        end

        private

        def counts
          out = {}
          if current_ability.can_any?("inquiries", :view)
            out[:new_inquiries] = in_branches(Inquiry.where(status: "new"), "inquiries").count
            out[:assigned_to_me] = in_branches(assigned_to_me, "inquiries").count
          end
          if current_ability.can_any?("careers.applications", :view)
            out[:new_applications] = in_branches(JobApplication.where(status: "new"), "careers.applications").count
          end
          out[:pickups_today] = pickups_today.count if current_ability.can_any?("pickup.fulfill", :manage)
          out[:photos_to_clear] = photos_to_clear.count if can_clear_photos?
          if current_ability.can_any?("ambros.announcements", :view)
            out[:announcements_ending_soon] = in_branches(announcements_ending_soon, "ambros.announcements").count
          end
          if current_ability.can_any?("current.rewards_catalog", :view)
            out[:low_stock_items] = low_stock_items.count
            out[:sold_out_items] = sold_out_items.count
          end
          out[:events_to_review] = events_to_review.count if current_ability.can_any?("current.events", :manage)
          if current_ability.owner?
            # The Owner fixes who gets emails, so the Owner hears when one didn't go out (slice N1a).
            out[:failed_alerts] = NotificationDelivery.needing_attention.count
            # Only an Owner can resend an invite.
            out[:stale_invites] = stale_invites.count
          end
          out
        end

        # Clearing happens in the media library, which needs media.assets (view); a custom role with
        # media.rights alone couldn't open the list the number points to.
        def can_clear_photos?
          current_ability.can?("media.rights", :manage) && current_ability.can?("media.assets", :view)
        end

        # The same island filter the matching list screen applies (nil branch ids = every island).
        def in_branches(relation, key)
          branch_ids = current_ability.branch_ids_for(key, :view)
          branch_ids.nil? ? relation : relation.where(branch_id: branch_ids)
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
