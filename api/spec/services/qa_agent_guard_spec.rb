require "rails_helper"

RSpec.describe QaAgentGuard do
  let(:pattern) { "qa-agent+qa-%@example.test" }
  let(:qa_role) { custom_role!("QA guard demo", "ambros.announcements" => "manage", "admin.audit_logs" => "view") }

  def qa_login!(*roles, tag: SecureRandom.hex(3), deactivated: false)
    user = staff_with_roles!(*roles, deactivated: deactivated)
    user.update!(email: "qa-agent+qa-#{tag}@example.test")
    user
  end

  def on_platform(mode, marker = mode)
    allow(PlatformMode).to receive(:current).and_return(mode)
    allow(PlatformRuntimeMarker).to receive(:current_environment).and_return(marker)
  end

  before { on_platform("preview") }

  it "passes a QA login that edits announcements and views the activity log, and never prints the email" do
    login = qa_login!(qa_role)
    staff_with_roles!("owner") # someone else, outside the pattern

    result = described_class.call(pattern)

    expect(result).to be_ok
    expect(result.lines).to eq([
      "staff=#{login.id} roles=\"QA guard demo\" active=yes sensitive=admin.audit_logs:view",
      "matches=1 active=1"
    ])
    expect(result.lines.join).not_to include("@")
  end

  it "matches case-insensitively with % and _ wildcards" do
    login = qa_login!(qa_role, tag: "ab")

    expect(described_class.call("QA-AGENT+QA-__@EXAMPLE.TEST").lines.first).to start_with("staff=#{login.id} ")
    expect(described_class.call("qa-agent+qa-_@example.test").reasons).to eq([ "pattern matches no staff logins" ])
  end

  it "writes nothing: no audit rows, no staff changes" do
    qa_login!(qa_role)

    expect { described_class.call(pattern) }
      .not_to(change { [ AuditLog.count, StaffUser.maximum(:updated_at), StaffRoleAssignment.count ] })
  end

  it "fails a blank pattern" do
    expect(described_class.call("  ").reasons).to eq([ "pattern is blank" ])
    expect(described_class.call(nil)).not_to be_ok
  end

  it "fails a pattern without +qa- so it can't check every login" do
    qa_login!(qa_role)

    expect(described_class.call("%").reasons).to eq([ "pattern must contain +qa-" ])
    expect(described_class.call("%@example.test").reasons).to eq([ "pattern must contain +qa-" ])
  end

  it "fails when the pattern matches no staff logins, so a typo can't pass" do
    qa_login!(qa_role)

    expect(described_class.call("qa-agnet+qa-%@example.test").reasons).to eq([ "pattern matches no staff logins" ])
  end

  it "fails a login that holds Owner, even deactivated" do
    login = qa_login!("owner", deactivated: true)

    result = described_class.call(pattern)

    expect(result.reasons).to eq([ "staff=#{login.id} holds Owner" ])
    expect(result.lines.first).to eq("staff=#{login.id} roles=\"Owner\" active=no sensitive=owner")
  end

  it "fails any sensitive permission other than viewing the activity log, whatever its scope" do
    branch = Branch.order(:id).first!
    applicants = custom_role!("QA guard applicants", "careers.applications" => "view")
    login = qa_login!(qa_role, [ applicants, { branch: branch } ], "current-guam-marketing")

    result = described_class.call(pattern)

    expect(result.reasons).to contain_exactly(
      "staff=#{login.id} holds sensitive permission careers.applications:view",
      "staff=#{login.id} holds sensitive permission current.campaign_approvals:manage",
      "staff=#{login.id} holds sensitive permission current.campaigns:view",
      "staff=#{login.id} holds sensitive permission current.qr_batches:manage"
    )
    expect(result.lines.first).to include("sensitive=admin.audit_logs:view,careers.applications:view,current.campaign_approvals:manage,current.campaigns:view,current.qr_batches:manage")
  end

  it "fails admin.audit_logs at manage even when another role holds it at view, in either order" do
    viewer = custom_role!("QA guard log viewer", "admin.audit_logs" => "view")
    # The catalog refuses manage on the activity log, so write the row the way a bad migration would.
    manager = custom_role!("QA guard log manager", {})
    StaffRolePermission.insert_all!([ { staff_role_id: manager.id, permission_key: "admin.audit_logs", level: "manage",
                                        created_at: Time.current, updated_at: Time.current } ])

    [ [ viewer, manager ], [ manager, viewer ] ].each_with_index do |roles, index|
      login = qa_login!(*roles, tag: "order#{index}")
      result = described_class.call("qa-agent+qa-order#{index}@example.test")

      expect(result.reasons).to eq([ "staff=#{login.id} holds sensitive permission admin.audit_logs:manage" ])
      expect(result.lines.first).to include("sensitive=admin.audit_logs:manage,admin.audit_logs:view")
    end
  end

  it "fails a global sensitive permission held through a branch- or store-scoped assignment" do
    branch = Branch.order(:id).first!
    store = PickupStore.order(:id).first || PickupStore.create!(slug: "qa-guard-store", name: "QA Guard Store", village: "Tamuning")
    members = custom_role!("QA guard members", "current.members" => "view")
    branch_login = qa_login!([ members, { branch: branch } ], tag: "branch")
    store_login = qa_login!([ members, { store: store } ], tag: "store")

    expect(described_class.call(pattern).reasons).to contain_exactly(
      "staff=#{branch_login.id} holds sensitive permission current.members:view",
      "staff=#{store_login.id} holds sensitive permission current.members:view"
    )
  end

  it "never prints the pattern or an email, even on failure" do
    qa_login!("owner", "current-guam-marketing", tag: "leak")
    on_platform("production")

    result = described_class.call(pattern)

    expect(result).not_to be_ok
    output = (result.lines + result.reasons).join("\n")
    expect(output).not_to include("@")
    expect(output).not_to include("qa-agent")
    expect(output).not_to include("+qa-")
  end

  it "fails each sensitive permission in the catalog except admin.audit_logs view" do
    StaffPermissionCatalog.all.select(&:sensitive).each do |permission|
      permission.levels.each do |level|
        next if permission.key == "admin.audit_logs" && level == "view"

        role = custom_role!("QA guard #{permission.key} #{level}", permission.key => level)
        login = qa_login!(role)
        expect(described_class.call("qa-agent+qa-%@example.test").reasons)
          .to include("staff=#{login.id} holds sensitive permission #{permission.key}:#{level}")
        login.staff_role_assignments.destroy_all
        login.update!(email: "retired-#{login.id}@example.test")
      end
    end
  end

  it "on a production database with no QA logins, reports exactly not-preview and no-match" do
    on_platform("production")

    expect(described_class.call(pattern).reasons).to eq([
      "platform is not preview (PLATFORM_MODE=\"production\", platform_runtime_markers=\"production\")",
      "pattern matches no staff logins"
    ])
  end

  it "fails outside preview, on either signal" do
    qa_login!(qa_role)

    on_platform("production", "preview")
    expect(described_class.call(pattern).reasons).to eq([
      "platform is not preview (PLATFORM_MODE=\"production\", platform_runtime_markers=\"preview\")"
    ])

    on_platform("preview", "production")
    expect(described_class.call(pattern)).not_to be_ok

    on_platform("test")
    expect(described_class.call(pattern)).not_to be_ok
  end
end
