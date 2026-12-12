# LC-16: an application is kept for 12 months after the later of the day it came in and the hiring
# decision (29 CFR 1602.14, 1627.3(b)(1)), not 12 months from submission alone.
#
# job_applications.decided_at / closed_reason: when HR closed it and how (hired, not selected,
# withdrew). job_postings.closed_at: when the job was closed; closing a job (or hiring someone for
# it) is a personnel action for every applicant to it, so each one's keep-until date moves out too.
#
# Backfill: an application already closed is treated as decided when it was last updated, and a
# job already closed as closed when it was last updated (the closest date we have). Each affected
# keep-until date becomes the later of what it is now and that date plus 12 months. It only ever
# moves later.
#
# Reversible: the way down drops the new columns. Keep-until dates the backfill moved later stay
# later on purpose: putting them back earlier would let the purge delete records the law still
# requires us to keep.
class AddHiringDecisionsToJobApplications < ActiveRecord::Migration[8.1]
  def up
    add_column :job_applications, :decided_at, :datetime
    add_column :job_applications, :closed_reason, :string
    add_check_constraint :job_applications,
                         "closed_reason IS NULL OR closed_reason IN ('hired', 'not_selected', 'withdrew')",
                         name: "job_applications_valid_closed_reason"
    add_column :job_postings, :closed_at, :datetime

    execute <<~SQL
      UPDATE job_postings SET closed_at = updated_at WHERE status = 'closed' AND closed_at IS NULL;
      UPDATE job_applications SET decided_at = updated_at WHERE status = 'closed' AND decided_at IS NULL;
      UPDATE job_applications
         SET retain_until = GREATEST(retain_until, decided_at + INTERVAL '12 months')
       WHERE decided_at IS NOT NULL;
      UPDATE job_applications AS a
         SET retain_until = GREATEST(a.retain_until, p.closed_at + INTERVAL '12 months')
        FROM job_postings AS p
       WHERE a.job_posting_id = p.id AND p.closed_at IS NOT NULL;
    SQL
  end

  def down
    remove_column :job_postings, :closed_at
    remove_check_constraint :job_applications, name: "job_applications_valid_closed_reason"
    remove_column :job_applications, :closed_reason
    remove_column :job_applications, :decided_at
  end
end
