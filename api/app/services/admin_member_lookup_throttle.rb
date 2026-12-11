# One budget for every way staff can look up a Rewards member: the Members screen (slice M1), the
# pickup desk's phone and member-code lookups (p2.07), and a member-code filter or download on the
# Pickups list (slice R5). Each staff member gets LIMIT lookups in WINDOW, across all three.
#
# The count comes from the activity log, so the check, the lookup and the audit entry that counts it
# run in one transaction holding a per-staff advisory lock. Two lookups from the same person (two
# tabs, a double tap) queue behind each other, so the 30th can't let a 31st through. Callers check
# the identifier's format first, so a typo never spends the budget or takes the lock.
module AdminMemberLookupThrottle
  ACTIONS = %w[pickup_desk.member_lookup reward_redemption.member_lookup member.lookup].freeze
  LIMIT = 30
  WINDOW = 10.minutes
  LOCK_NAMESPACE = "admin_member_lookup".freeze

  # Raised when the person has used their budget; nothing was looked up or logged.
  class Limited < StandardError
    def retry_after = WINDOW.to_i
  end

  module_function

  # Yields inside the lock, once the budget allows it. The block returns
  # [result, audit target_id, audit metadata]; the audit entry is written before the lock goes.
  def lookup!(staff_user:, action:, target_type:, request_id: nil)
    raise ArgumentError, "unknown member lookup action #{action}" unless ACTIONS.include?(action)

    ActiveRecord::Base.transaction(requires_new: true) do
      ConsumerAuthLock.acquire!(LOCK_NAMESPACE, staff_user.id)
      raise Limited if used(staff_user) >= LIMIT

      result, target_id, metadata = yield
      AuditLog.record!(actor: staff_user, action: action, target_type: target_type, target_id: target_id,
                       metadata: metadata, request_id: request_id)
      result
    end
  end

  def used(staff_user)
    AuditLog.where(actor_staff_user_id: staff_user.id, action: ACTIONS).where(created_at: WINDOW.ago..).count
  end
end
