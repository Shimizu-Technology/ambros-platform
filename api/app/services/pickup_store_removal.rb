# Deletes a pickup store that nothing uses (DELETE /api/v1/admin/pickup_stores/:id).
#
# The in-use check and the delete run under the store row lock (FOR UPDATE). A booking takes
# FOR KEY SHARE on the same row while it resolves the store (RewardRedemptionCreator), so the two
# serialize: a booking already holding the store makes the removal wait and then see the new
# pickup (:in_use); a removal already holding it makes the booking wait and then find no store
# (invalid_pickup_store). Any restrict refusal that still slips through answers :in_use too.
class PickupStoreRemoval
  LOCKED_EVENT = "locked.pickup_store_removal".freeze

  def self.call(store:, staff_user: nil, request_id: nil)
    ActiveRecord::Base.transaction do
      locked = PickupStore.lock.find_by(id: store.id)
      next :not_found if locked.nil?

      ActiveSupport::Notifications.instrument(LOCKED_EVENT, pickup_store_id: locked.id)
      next :in_use if locked.reward_redemptions.exists? || locked.staff_role_assignments.exists?

      slug = locked.slug
      locked.destroy!
      AuditLog.record!(actor: staff_user, action: "pickup_store.deleted", target_type: "PickupStore",
                       target_id: locked.id, metadata: { slug: slug }, request_id: request_id)
      :deleted
    end
  rescue ActiveRecord::RecordNotDestroyed, ActiveRecord::InvalidForeignKey, ActiveRecord::DeleteRestrictionError
    :in_use
  end
end
