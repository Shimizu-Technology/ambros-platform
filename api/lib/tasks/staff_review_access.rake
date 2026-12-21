namespace :staff_roles do
  desc "Grant review access on unchanged built-ins. Keep the printed ids for rollback."
  task backfill_review_access: :environment do
    ids = StaffRoleDefaults.backfill_review_access!
    puts ids.empty? ? "No grants added." : "Undo with GRANT_IDS=#{ids.join(',')} bin/rails staff_roles:undo_review_access"
  end

  desc "Remove only unchanged review grants from the specified backfill"
  task undo_review_access: :environment do
    raw = ENV["GRANT_IDS"].to_s.strip
    abort "GRANT_IDS must contain the backfilled permission ids" if raw.empty?

    result = StaffRoleDefaults.undo_review_access!(raw.split(",", -1).map { |id| Integer(id, 10) }.uniq)
    result.each { |status, ids| puts "#{status.capitalize} ids: #{ids.join(',').presence || 'none'}" }
  end
end
