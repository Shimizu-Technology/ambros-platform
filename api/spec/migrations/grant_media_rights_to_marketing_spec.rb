require "rails_helper"
require Rails.root.join("db/migrate/20261211050000_grant_media_rights_to_marketing")

# media.rights reaches databases whose roles are already seeded (slice M1c): the marketing role
# gets it only while it still has exactly its seeded permissions. A role an Owner edited is left
# alone. Each example's transaction restores the rows.
RSpec.describe GrantMediaRightsToMarketing do
  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  let(:marketing) { StaffRoleDefaults.role!("current-guam-marketing") }

  # Restore the permission set as it stood before campaign approval was introduced.
  before { marketing.staff_role_permissions.where(permission_key: %w[current.campaigns current.campaign_approvals]).delete_all }

  def rights_level
    marketing.staff_role_permissions.reload.find_by(permission_key: "media.rights")&.level
  end

  it "adds media.rights to an unedited marketing role" do
    migrate(:down)
    expect(rights_level).to be_nil

    migrate(:up)

    expect(rights_level).to eq("manage")
  end

  it "re-runs quietly once media.rights is there, without calling the role edited" do
    migrate(:down)
    migrate(:up)
    expect { described_class.new.migrate(:up) }.not_to output(/edited by an Owner/).to_stdout
    expect(rights_level).to eq("manage")
  end

  it "leaves a marketing role an Owner edited alone" do
    migrate(:down)
    marketing.staff_role_permissions.find_by!(permission_key: "current.qr_batches").destroy!

    migrate(:up)

    expect(rights_level).to be_nil
  end
end
