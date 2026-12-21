require "csv"

class RewardImport
  class Report
    attr_reader :totals

    def initialize(io, run_id, dry_run)
      @csv = CSV.new(io)
      @csv << %w[row member_id batch_id result reason input_points imported_before delta credit imported_after
                 ledger_after difference active_since]
      @totals = { run_id: run_id, dry_run: dry_run, new_members: 0, matched: 0, conflicts: 0, rejected: 0,
                  pending_deltas: 0, input_points: 0, credit: 0, imported_after: 0, ledger_after: 0,
                  difference: 0, active_since: 0, reasons: Hash.new(0) }
    end

    def add(row, result, reason: nil, batch: nil, before: nil, credit: 0, imported: nil, ledger: nil, active: false)
      totals[result] += 1
      totals[:reasons][reason] += 1 if reason
      totals[:pending_deltas] += 1 if reason == "requires APPLY_DELTAS=1"
      totals[:active_since] += 1 if active
      # Invalid rows never echo arbitrary input into a spreadsheet.
      id = row[:member_id] if row[:member_id]&.match?(/\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}\z/)
      points = row[:balance] if row[:balance].is_a?(Integer)
      totals[:input_points] += points.to_i
      totals[:credit] += credit
      totals[:imported_after] += imported.to_i
      totals[:ledger_after] += ledger.to_i
      totals[:difference] = totals[:input_points] - totals[:imported_after]
      @csv << [ row[:line], id, batch, result, reason, points, before, before && points - before,
                credit, imported, ledger, imported && points - imported, active ]
    end
  end
end
