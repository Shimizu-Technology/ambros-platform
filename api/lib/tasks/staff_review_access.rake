namespace :staff_roles do
  desc "Grant review access on unchanged built-ins. Keep the printed ids for rollback."
  task backfill_review_access: :environment do
    ids = StaffRoleDefaults.backfill_review_access!
    puts ids.empty? ? "No grants added." : "Undo with GRANT_IDS=#{ids.join(',')} bin/rails staff_roles:undo_review_access"
  end

  desc "Remove only unchanged review grants from the specified backfill"
  task undo_review_access: :environment do
    ids = ENV.fetch("GRANT_IDS").split(",").map { |id| Integer(id, 10) }
    StaffRoleDefaults.undo_review_access!(ids)
  end
end
