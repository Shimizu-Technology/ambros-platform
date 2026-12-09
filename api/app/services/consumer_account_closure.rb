# Account closure (DELETE /api/v1/rewards/me). One transaction under ConsumerAuthLock: revoke every
# session, delete every challenge, anonymize the row and write the PII-free audit entry. A second
# closure that was waiting on the lock sees the closed row and does nothing.
class ConsumerAccountClosure
  def self.call(account:, request_id: nil, now: Time.current)
    ConsumerAuthLock.for_account(account) do |locked|
      next :already_closed if locked.nil? || locked.closed?

      locked.consumer_sessions.where(revoked_at: nil)
            .update_all(revoked_at: now, revoked_reason: "account_closed", updated_at: now)
      locked.consumer_otp_challenges.delete_all
      locked.anonymize!(at: now)
      AuditLog.record!(
        actor: nil,
        actor_role: "consumer",
        action: "consumer.account_closed",
        target_type: "ConsumerAccount",
        target_id: locked.id,
        request_id: request_id
      )
      :closed
    end
  end
end
