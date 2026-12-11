# Finishes refunding a called-off prize drawing in batches (slice D1), after the web request
# refunded the first RewardDrawingCallOff::REQUEST_BATCH entries. Each run refunds one batch and
# queues the next while entries are left. Safe to run twice or after a failure: RewardDrawingCallOff
# skips anything already refunded. The Drawings tab shows what is left and a "Finish refunding"
# button either way.
class RewardDrawingCallOffJob < ApplicationJob
  queue_as :default

  retry_on StandardError, wait: :polynomially_longer, attempts: 5

  def perform(reward_item_id, staff_user_id = nil)
    item = RewardItem.find_by(id: reward_item_id)
    return if item.nil? || !item.drawing_called_off?

    staff = staff_user_id && StaffUser.find_by(id: staff_user_id)
    result = RewardDrawingCallOff.call!(item: item, staff_user: staff, limit: RewardDrawingCallOff::REQUEST_BATCH)
    self.class.perform_later(reward_item_id, staff_user_id) if result.remaining_entries.positive?
  end
end
