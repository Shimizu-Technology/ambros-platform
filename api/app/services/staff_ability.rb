class StaffAbility
  attr_reader :staff_user

  def initialize(staff_user)
    @staff_user = staff_user
    @assignments = staff_user ? staff_user.staff_role_assignments.to_a : []
  end

  def active?
    staff_user.present? && staff_user.active?
  end

  def super_admin?
    active? && role?("super_admin")
  end

  def hr_manager?
    active? && role?("hr_manager")
  end

  def global_hr_manager?
    active? && @assignments.any? { |a| a.role == "hr_manager" && a.branch_id.nil? }
  end

  def marketing?
    active? && role?("marketing")
  end

  def branch_manager?
    active? && role?("branch_manager")
  end

  def rewards_ops?
    active? && role?("rewards_ops")
  end

  def all_stores_rewards_ops?
    active? && @assignments.any? { |a| a.role == "rewards_ops" && a.pickup_store_id.nil? }
  end

  def hr_branch_ids
    return [] unless active?

    @assignments.select { |a| a.role == "hr_manager" && a.branch_id.present? }.map(&:branch_id).uniq
  end

  def managed_branch_ids
    return [] unless active?

    @assignments.select { |a| a.role == "branch_manager" && a.branch_id.present? }.map(&:branch_id).uniq
  end

  def pickup_store_ids
    return [] unless active?

    @assignments.select { |a| a.role == "rewards_ops" && a.pickup_store_id.present? }.map(&:pickup_store_id).uniq
  end

  def manage_staff?
    super_admin?
  end

  def view_audit_logs?
    super_admin?
  end

  def manage_site_settings?
    super_admin?
  end

  def manage_media_assets?
    super_admin? || marketing?
  end

  def manage_history_milestones?
    super_admin? || marketing?
  end

  # Spec §3 `contact_desks`: marketing and super_admin manage every desk; a branch_manager
  # manages only the desks of its own branch(es); every other role gets 403.
  def manage_contact_desks?
    super_admin? || marketing? || branch_manager?
  end

  def manage_all_contact_desks?
    super_admin? || marketing?
  end

  def manage_contact_desk_branch?(branch_id)
    return true if manage_all_contact_desks?
    return false if branch_id.nil?

    managed_branch_ids.include?(branch_id.to_i)
  end

  # nil = every branch.
  def contact_desk_branch_ids
    return nil if manage_all_contact_desks?

    managed_branch_ids
  end

  # Spec §3 `leadership_profiles`: marketing and super_admin only.
  def manage_leadership_profiles?
    super_admin? || marketing?
  end

  def manage_brands?
    super_admin? || marketing?
  end

  def manage_promotions?
    super_admin? || marketing?
  end

  # Spec §3 marketing: "Current Guam promos, rewards catalog, QR batches".
  def manage_reward_qr_batches?
    super_admin? || marketing?
  end

  def manage_events?
    super_admin? || marketing?
  end

  def manage_branches?
    super_admin? || branch_manager?
  end

  def manage_all_branches?
    super_admin?
  end

  def manage_branch?(branch_id)
    return true if super_admin?
    return false if branch_id.nil?

    managed_branch_ids.include?(branch_id.to_i)
  end

  def manage_global_announcements?
    super_admin? || marketing?
  end

  def manage_announcements?(branch_id: :any)
    return true if super_admin? || marketing?
    return managed_branch_ids.any? if branch_id == :any
    return false if branch_id.nil?

    managed_branch_ids.include?(branch_id.to_i)
  end

  def manage_all_inquiries?
    super_admin? || marketing?
  end

  def manage_inquiries?(branch_id: :any)
    return true if manage_all_inquiries?
    return managed_branch_ids.any? if branch_id == :any
    return false if branch_id.nil?

    managed_branch_ids.include?(branch_id.to_i)
  end

  def manage_inquiry?(inquiry)
    return false if inquiry.nil?

    manage_inquiries?(branch_id: inquiry.branch_id)
  end

  def access_jobs_admin?
    super_admin? || hr_manager? || branch_manager?
  end

  def manage_jobs?(branch_id: nil)
    return true if super_admin? || global_hr_manager?
    return false if branch_id.nil?

    hr_branch_ids.include?(branch_id.to_i) || managed_branch_ids.include?(branch_id.to_i)
  end

  def accessible_job_branch_ids
    return nil if super_admin? || global_hr_manager?

    (hr_branch_ids + managed_branch_ids).uniq
  end

  def access_templates_admin?
    super_admin? || hr_manager?
  end

  def manage_global_application_templates?
    super_admin? || global_hr_manager?
  end

  def manage_application_templates?(branch_id: nil)
    return true if super_admin? || global_hr_manager?
    return false if branch_id.nil?

    hr_branch_ids.include?(branch_id.to_i)
  end

  def access_applications_admin?
    super_admin? || hr_manager?
  end

  def view_applications?(branch_id: nil)
    return true if super_admin? || global_hr_manager?
    return false if branch_id.nil?

    hr_branch_ids.include?(branch_id.to_i)
  end

  def accessible_hr_branch_ids
    return nil if super_admin? || global_hr_manager?

    hr_branch_ids
  end

  def fulfill_redemptions?(pickup_store_id: nil)
    return true if super_admin? || all_stores_rewards_ops?
    return false if pickup_store_id.nil?

    pickup_store_ids.include?(pickup_store_id.to_i)
  end

  def permitted_sections
    return [] unless active?

    sections = [ "dashboard" ]
    sections << "staff" if manage_staff?
    sections << "site_settings" if manage_site_settings?
    sections << "audit_logs" if view_audit_logs?
    sections << "branches" if manage_branches?
    sections << "announcements" if manage_announcements?
    sections << "inquiries" if manage_inquiries?
    sections << "brands" if manage_brands?
    sections << "history" if manage_history_milestones?
    sections << "leadership" if manage_leadership_profiles?
    sections << "contact_desks" if manage_contact_desks?
    sections << "events" if manage_events?
    sections << "careers" if super_admin? || hr_manager? || branch_manager?
    sections << "applications" if super_admin? || hr_manager?
    sections << "promotions" if manage_promotions?
    sections << "rewards_qr" if manage_reward_qr_batches?
    sections << "rewards_pickup" if super_admin? || rewards_ops?
    sections.uniq
  end

  private

  def role?(name)
    @assignments.any? { |a| a.role == name }
  end
end
