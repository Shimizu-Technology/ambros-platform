class RewardImport
  Forbidden = Class.new(StandardError)
  REASONS = {
    "legacy_opening_balance" => "Opening Rewards balance",
    "legacy_adjustment" => "Opening balance correction",
    "legacy_reversal" => "Opening balance reversed"
  }.freeze

  # Defer opening the file until the same authorization used for in-memory reports succeeds.
  def self.with_report(token:, path:, dry_run: true)
    file = nil
    service = new(token: token, dry_run: dry_run) { file = Report.open(path) }
    yield service
  ensure
    file&.close
  end

  def initialize(token:, output: nil, dry_run: true)
    verified = ClerkStaffJwtVerifier.verify(token)
    @owner = StaffUser.with_access.active_owners.find_by(clerk_user_id: verified.subject)
    raise Forbidden, "Active Owner required" unless @owner&.ability&.owner?
    raise Forbidden, "Two-step sign-in required" if @owner.mfa_required? && !verified.mfa_verified?

    @dry_run = dry_run
    @run_id = SecureRandom.uuid
    @report = Report.new(output || yield, @run_id, dry_run)
  end

  def import(path:, mapping: Export::MAPPING, apply_deltas: false)
    export = Export.new(path, mapping)
    export.validate_headers!
    @source = export.source
    @apply_deltas = apply_deltas
    audit("import") do
      export.each.each_slice(250) do |chunk|
        valid = chunk.reject { |row| row[:error] || row[:conflict] }
        matches = Matches.new(valid, @source) if @dry_run && valid.any?
        chunk.each do |row|
          if row[:error]
            @report.add(row, result: :rejected, reason: row[:error])
          elsif row[:conflict]
            @report.add(row, result: :conflicts, reason: row[:conflict])
          else
            result = @dry_run ? process(row, matches) : apply(row)
            @report.add(row, **result)
          end
        end
      end
    end
  end

  def rollback(batch_id:)
    raise ArgumentError, "Invalid batch" unless batch_id.to_s.match?(/\A[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\z/)

    members = RewardImportMember.where(batch_id: batch_id)
    raise ArgumentError, "Unknown batch" unless members.exists?

    audit("rollback", batch_id) do
      members.find_each do |member|
        result = if @dry_run
          reverse(member, member.consumer_account)
        else
          ConsumerAuthLock.for_account(member.consumer_account) { |account| reverse(member.reload, account) }
        end
        @report.add({ member_id: member.legacy_member_id, input_points: 0 }, **result)
      end
    end
  end

  private

  def audit(operation, target = @run_id)
    action = "reward_import.#{operation}"
    if @dry_run
      Rails.logger.info("#{action} preview owner=#{@owner.id} target=#{target}")
    else
      AuditLog.record!(actor: @owner, action: "#{action}.started", target_type: "RewardImport", target_id: target,
                       metadata: { run_id: @run_id, source: @source, apply_deltas: @apply_deltas })
    end
    begin
      ActiveRecord::Base.uncached { yield }
      completed = true
      @report.totals
    ensure
      unless @dry_run
        AuditLog.record!(actor: @owner, action: completed ? action : "#{action}.failed",
                         target_type: "RewardImport", target_id: target, metadata: audit_metadata)
      end
    end
  end

  def audit_metadata
    # AuditLog filters keys containing "phone" or "email". Keep the fixed reason
    # labels as values and leave the operator's reasons hash intact.
    totals = @report.totals
    reason_counts = totals.fetch(:reasons).map { |reason, count| { reason: reason, count: count } }
    totals.except(:reasons).merge(reason_counts: reason_counts)
  end

  def apply(row)
    ActiveRecord::Base.transaction(requires_new: true) do
      ConsumerAuthLock.acquire!("phone", row[:phone]) if row[:phone]
      ConsumerAuthLock.acquire!("email", ConsumerEmail.digest(row[:email])) if row[:email]
      process(row, Matches.new([ row ], @source, lock: true))
    end
  rescue ActiveRecord::RecordNotUnique
    { result: :conflicts, reason: "concurrent identity change" }
  end

  def process(row, matches)
    account, member, conflict = matches.resolve(row)
    return { result: :conflicts, reason: conflict } if conflict
    return { result: :rejected, reason: "missing eligibility evidence" } unless account || row[:attested_at]

    result = account ? :matched : :new_members
    before, ledger = matches.balances(account, member)
    delta = row[:balance] - before
    if member && delta.nonzero? && !@apply_deltas
      reason = "requires APPLY_DELTAS=1"
    elsif ledger + delta < 0
      reason = "insufficient balance"
      result = :conflicts
    end
    credit = reason ? 0 : delta
    imported = before
    unless @dry_run || reason
      opening = member.nil?
      member ||= enroll(row, account)
      post(member, opening ? "legacy_opening_balance" : "legacy_adjustment", credit)
      imported = member.entries.sum(:delta_points)
      ledger = RewardLedgerEntry.balance_for(member.consumer_account_id)
    end
    { result: result, reason: reason, batch: member&.batch_id || @run_id,
      before: before, credit: credit, imported: imported, ledger: ledger }
  end

  def enroll(row, account)
    unless account
      at = row[:attested_at]
      account = ConsumerAccount.create!(phone_e164: row[:phone], email: row[:email], status: "pending_verification",
                                        age_verified_at: at, exclusion_attested_at: at, residency_attested_at: at)
      join_digest = account.email_digest
    end
    member = RewardImportMember.create!(source: @source, legacy_member_id: row[:member_id],
                                        consumer_account: account, batch_id: @run_id,
                                        join_email_digest: join_digest, expires_on: row[:expires_on])
    ConsentEvent::CHANNELS.each { |channel| consent(row, account, channel) }
    member
  end

  def consent(row, account, channel)
    at = row[:"#{channel}_at"]
    contact = channel == "sms" ? row[:phone] : row[:email]
    return unless at && contact == ConsentRecorder.account_contact(account, channel)

    latest = ConsentEvent.latest_for_contact(channel, ConsentEvent.contact_hmac(channel, contact))
    return if latest && latest.occurred_at >= at

    args = { account: account, channel: channel, source: "legacy_import", at: at }
    if row[:"#{channel}_consent"] == "yes"
      return if latest&.action == "opt_out"
      # Unchecked boxes may leave no event. Respect Join on both channels and a
      # later email confirmation on email only, without changing the SMS cutoff.
      verifications = [ account.phone_verified_at, account.email_verified_at ].compact
      decision_at = channel == "email" ? verifications.max : verifications.min
      return if account.active? && decision_at && decision_at >= at

      text = row.fetch(:"#{channel}_text")
      ConsentRecorder.opt_in!(**args, version: "legacy-#{Digest::SHA256.hexdigest(text)}", text: text)
    else
      ConsentRecorder.opt_out!(**args)
    end
  end

  def post(member, kind, delta)
    return if delta.zero?

    RewardLedgerEntry.create!(consumer_account_id: member.consumer_account_id, entry_kind: kind,
                              import_batch_id: member.batch_id, legacy_member_id: member.legacy_member_id,
                              delta_points: delta, reason: REASONS.fetch(kind),
                              idempotency_key: "#{kind}:#{member.id}:#{member.entries.maximum(:id) || 0}")
  end

  def reverse(member, account)
    active = [ account.phone_verified_at, account.email_verified_at ].compact.any? { |at| at > member.created_at } ||
             account.consumer_sessions.where("created_at > :at OR last_refreshed_at > :at", at: member.created_at).exists? ||
             account.reward_ledger_entries.where(import_batch_id: nil).where("created_at > ?", member.created_at).exists?
    before = member.entries.sum(:delta_points)
    ledger = RewardLedgerEntry.balance_for(account.id)
    conflict = ledger < before
    credit = conflict ? 0 : -before
    if !@dry_run && !conflict && !member.rolled_back_at
      post(member, "legacy_reversal", credit)
      member.update!(rolled_back_at: Time.current)
    end
    { result: conflict ? :conflicts : :matched, batch: member.batch_id,
      reason: conflict ? "insufficient balance" : nil, before: before, credit: credit,
      imported: member.entries.sum(:delta_points), ledger: RewardLedgerEntry.balance_for(account.id), active: active }
  end
end
