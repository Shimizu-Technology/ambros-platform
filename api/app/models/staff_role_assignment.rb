# One role given to one person with one explicit scope (spec §3a): all (both NULL), branch(B) or
# store(S). The database CHECK allows at most one of branch_id / pickup_store_id, and a trigger
# keeps Owner all-scope only.
class StaffRoleAssignment < ApplicationRecord
  belongs_to :staff_user
  belongs_to :staff_role
  belongs_to :branch, optional: true
  belongs_to :pickup_store, optional: true

  validate :single_scope
  validate :owner_is_all_scope

  def scope_kind
    if branch_id.present?
      :branch
    elsif pickup_store_id.present?
      :store
    else
      :all
    end
  end

  def all_scope?
    scope_kind == :all
  end

  def owner?
    staff_role&.owner? == true
  end

  private

  def single_scope
    return unless branch_id.present? && pickup_store_id.present?

    errors.add(:base, "An assignment is limited to one branch or one store, not both")
  end

  def owner_is_all_scope
    return unless owner? && !all_scope?

    errors.add(:base, "The Owner role can only be assigned to everything (no branch or store limit)")
  end
end
