# Slice C5: walk-in and paper applications land in the same inbox. `source` says how it came in
# (online through the apply page, or paper entered by HR); `entered_by_staff_user_id` is the HR
# person who typed it in or attached the scan. Every existing application came in online.
class AddSourceToJobApplications < ActiveRecord::Migration[8.1]
  def change
    add_column :job_applications, :source, :string, null: false, default: "online"
    add_reference :job_applications, :entered_by_staff_user, foreign_key: { to_table: :staff_users, on_delete: :nullify }
    add_check_constraint :job_applications, "source IN ('online', 'paper')", name: "job_applications_valid_source"
    add_index :job_applications, %i[source created_at]
  end
end
