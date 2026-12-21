require "csv"

class RewardImport
  class Report
    NEAR_EXPIRY_DAYS = 30
    attr_reader :totals

    def self.open(path)
      requested = Pathname.new(path)
      reject_unsafe_directory!(requested.dirname.expand_path)
      directory = requested.dirname.realpath
      reject_unsafe_directory!(directory)

      File.open(directory.join(requested.basename), File::WRONLY | File::CREAT | File::EXCL, 0o600)
    end

    def self.reject_unsafe_directory!(directory)
      directory.ascend do |dir|
        if File.identical?(dir, Rails.root) || dir.basename.to_s.casecmp?("public")
          raise ArgumentError, "Keep reports outside the app and public directories"
        end
      end
    end

    def initialize(io, run_id, dry_run)
      @key = MarketingConsentKey.subkey(:import_report)
      @today = Time.current.in_time_zone("Pacific/Guam").to_date
      @csv = CSV.new(io)
      @csv << %w[row member_id_hmac batch_id result reason input_points imported_before delta credit imported_after
                 ledger_after difference active_since expires_on warning]
      @totals = { run_id: run_id, dry_run: dry_run, new_members: 0, matched: 0, conflicts: 0, rejected: 0,
                  pending_deltas: 0, input_points: 0, credit: 0, imported_after: 0, ledger_after: 0,
                  difference: 0, mismatched_rows: 0, abs_difference: 0, past_expiry: 0, near_expiry: 0,
                  active_since: 0, unsupported_phone_only: 0, reasons: Hash.new(0) }
    end

    def add(row, result:, reason: nil, batch: nil, before: nil, credit: 0, imported: nil, ledger: nil, active: false)
      totals[result] += 1
      totals[:reasons][reason] += 1 if reason
      totals[:pending_deltas] += 1 if reason == "requires APPLY_DELTAS=1"
      totals[:active_since] += 1 if active
      # Invalid rows never echo arbitrary input into a spreadsheet.
      id = OpenSSL::HMAC.hexdigest("SHA256", @key, row[:member_id]) if row[:member_id].present?
      expiry = row[:expires_on] if row[:expires_on].is_a?(Date)
      points = row[:input_points]
      totals[:input_points] += points.to_i
      totals[:credit] += credit
      totals[:imported_after] += imported.to_i
      totals[:ledger_after] += ledger.to_i
      difference = points - imported.to_i if points
      totals[:difference] += difference.to_i
      totals[:mismatched_rows] += 1 if difference&.nonzero?
      totals[:abs_difference] += difference.to_i.abs
      if expiry && points&.positive? && result != :rejected
        totals[:past_expiry] += 1 if expiry < @today
        totals[:near_expiry] += 1 if expiry.between?(@today, @today + NEAR_EXPIRY_DAYS)
      end
      if totals[:dry_run] && result != :rejected && row[:phone] && !row[:email] && !ConsumerPhone.country_allowed?(row[:phone])
        warning = "phone country not supported for sign-in"
        totals[:unsupported_phone_only] += 1
      end
      @csv << [ row[:line], id, batch, result, reason, points, before, before && points - before,
                credit, imported, ledger, difference, active, expiry, warning ]
    end
  end
end
