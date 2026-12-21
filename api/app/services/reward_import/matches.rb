class RewardImport
  class Matches
    # Read a chunk in a fixed number of queries for previews. Inside a write transaction,
    # resolve a single row again under the contact and account locks.
    def self.contact_scope(rows)
      phones = rows.filter_map { |r| r[:phone] }
      emails = rows.filter_map { |r| r[:email] && ConsumerEmail.digest(r[:email]) }
      open = ConsumerAccount.open_accounts
      open.where(phone_e164: phones).or(open.where(email_digest: emails))
    end

    def initialize(rows, source, lock: false)
      scope = self.class.contact_scope(rows)
      accounts = (lock ? scope.order(:id).lock : scope).to_a
      @phones = accounts.group_by(&:phone_e164)
      @emails = accounts.group_by(&:email_digest)
      ids = accounts.map(&:id)
      members = RewardImportMember.where(source: source, legacy_member_id: rows.pluck(:member_id))
                                  .or(RewardImportMember.where(consumer_account_id: ids)).to_a
      @by_id = members.index_by { |m| [ m.source, m.legacy_member_id ] }
      @by_account = members.index_by(&:consumer_account_id)
      @source = source
      @balances = RewardLedgerEntry.where(consumer_account_id: ids).group(:consumer_account_id, :import_batch_id).sum(:delta_points)
    end

    def resolve(row)
      phone = @phones[row[:phone]] if row[:phone]
      email = @emails[ConsumerEmail.digest(row[:email])] if row[:email]
      candidates = Array(phone) | Array(email)
      return [ nil, nil, "ambiguous contact" ] if candidates.many?

      account = candidates.first
      member = @by_id[[ @source, row[:member_id] ]]
      return [ nil, nil, "batch rolled back" ] if member&.rolled_back_at
      return [ nil, nil, "identity changed" ] if member && member.consumer_account_id != account&.id
      return [ nil, nil, "account already linked" ] if account && @by_account[account.id] != member
      # An unfinished Join has no proof of contact ownership. Only the original
      # import link can identify a pending account on a rerun.
      return [ nil, nil, "pending signup" ] if account&.pending_verification? && member.nil?
      return [ nil, nil, "account suspended" ] if account&.suspended?
      return [ nil, nil, "unverified email match" ] if !phone && account && !account.email_only? && !account.email_verified_at

      [ account, member, nil ]
    end

    def balances(account, member)
      native = @balances.fetch([ account&.id, nil ], 0)
      imported = member ? @balances.fetch([ account.id, member.batch_id ], 0) : 0
      [ imported, native + imported ]
    end
  end
end
