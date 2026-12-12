# LC-19: an inquiry closed (or marked spam) more than 24 months ago loses its personal details:
# contact name, email and phone, organization, message, details, notes (the old notes box and the
# timeline) and the IP hash. Its reference, kind, team, island, status, outcome and dates stay, so
# counts still add up. One on legal hold is skipped until the hold is released.
#
# Daily (config/recurring.yml), in every mode. INQUIRY_RETENTION_MONTHS can lengthen the period,
# never shorten it below the 24 months the privacy policy promises. Audited with counts only, like
# CareersRetentionPurgeJob: one entry per batch, written in the same transaction as that batch's
# removals, so a later failure can't leave removals without their counts. A run that clears nothing
# writes one entry saying so.
class InquiryRetentionJob < ApplicationJob
  queue_as :default

  BATCH = 200

  def self.retention_period(env: ENV)
    months = env["INQUIRY_RETENTION_MONTHS"].to_s.strip
    months.match?(/\A\d+\z/) ? [ months.to_i, 24 ].max.months : Inquiry::RETENTION_PERIOD
  end

  def perform(as_of: Time.current)
    cutoff = as_of.is_a?(String) ? Time.zone.parse(as_of) : as_of
    period = self.class.retention_period
    # Counted once, and reported on the run's first entry only, so it isn't added up per batch.
    skipped_legal_hold_count = Inquiry.due_but_on_legal_hold(at: cutoff, period: period).count
    run = { cutoff: cutoff, period: period, skipped: skipped_legal_hold_count, batches: 0 }
    anonymized_count = 0
    removed_notes_count = 0

    loop do
      batch_done, batch_notes = anonymize_batch(run)
      anonymized_count += batch_done
      removed_notes_count += batch_notes
      break if batch_done < BATCH
    end

    if run[:batches].zero?
      Inquiry.transaction { record_audit!(run, anonymized: 0, notes: 0) }
    end

    { anonymized_count: anonymized_count, removed_notes_count: removed_notes_count,
      skipped_legal_hold_count: skipped_legal_hold_count }
  end

  private

  # One short transaction per batch. The rows are locked and re-checked, so an inquiry reopened or
  # put on hold while the job runs is left alone. Notes can only be deleted on their own here: the
  # database allows it once the inquiry is anonymized, inside this transaction's setting.
  def anonymize_batch(run)
    Inquiry.transaction do
      Inquiry.connection.execute("SET LOCAL ambros.inquiry_retention = 'on'")
      ids = Inquiry.due_for_retention(at: run[:cutoff], period: run[:period])
                   .order(:id).limit(BATCH).lock("FOR UPDATE SKIP LOCKED").pluck(:id)
      next [ 0, 0 ] if ids.empty?

      now = Time.current
      Inquiry.where(id: ids).update_all(
        contact_name: nil, contact_email: nil, contact_phone: nil, organization_name: nil,
        message: nil, details_json: nil, internal_notes: nil, submitted_ip_hash: nil,
        anonymized_at: now, updated_at: now
      )
      notes = InquiryNote.where(inquiry_id: ids).delete_all
      record_audit!(run, anonymized: ids.size, notes: notes)
      run[:batches] += 1
      [ ids.size, notes ]
    end
  end

  def record_audit!(run, anonymized:, notes:)
    AuditLog.record!(
      actor: nil,
      actor_role: "system",
      action: "inquiry.retention_purge",
      target_type: "Inquiry",
      target_id: "batch",
      metadata: {
        anonymized_count: anonymized,
        removed_notes_count: notes,
        skipped_legal_hold_count: run[:batches].zero? ? run[:skipped] : 0,
        retention_months: (run[:period] / 1.month).round,
        as_of: run[:cutoff].utc.iso8601
      }
    )
  end
end
