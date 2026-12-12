require "rails_helper"

# Slice TB-dash: the member spreadsheet, Owner-only and fixed in code (not a permission).
# Masked phone numbers unless whole ones are asked for on purpose, every download in the activity
# log, a per-person hourly limit, and the rows streamed a batch at a time.
RSpec.describe "Admin member export", type: :request do
  let!(:owner) { staff_with_roles!("owner") }
  let!(:marketing) { staff_with_roles!("current-guam-marketing") }
  let!(:members_desk) { staff_with_roles!(custom_role!("Members #{SecureRandom.hex(3)}", "current.members" => "view")) }
  let(:brand) { reward_brand(slug: "spec-export-lager") }

  before { configure_test_clerk_jwks! }

  def export(user, query = "")
    get "/api/v1/admin/members/export.csv#{query}", headers: staff_headers(user, mfa: true)
  end

  def rows
    response.body.delete_prefix("\uFEFF").split("\r\n").map do |line|
      line.scan(/"((?:[^"]|"")*)"/).flatten.map { |cell| cell.gsub('""', '"') }
    end
  end

  def refused_as_owner_only
    expect(response).to have_http_status(:forbidden)
    expect(response.parsed_body).to include("code" => "owner_required", "message" => "Only an Owner can download the member list.")
    expect(response.headers["Cache-Control"]).to include("no-store")
  end

  describe "Owner only, fixed in code" do
    it "refuses every role but Owner, including one holding every Rewards permission" do
      everything = custom_role!("Everything Rewards #{SecureRandom.hex(3)}",
                                StaffPermissionCatalog.all.select { |p| p.area == "current" }.to_h { |p| [ p.key, p.levels.last ] })
      [ marketing, members_desk, staff_with_roles!(everything) ].each do |user|
        expect { export(user) }.not_to(change { AuditLog.where(action: "member.exported").count })
        refused_as_owner_only
      end
      export(owner)
      expect(response).to have_http_status(:ok)
    end

    it "can't be given to a role: not a permission, so a role edit and Copy Owner can't add it" do
      expect(StaffPermissionCatalog.key?("current.member_export")).to be(false)
      owner_h = staff_headers(owner, mfa: true).merge("Content-Type" => "application/json")
      role = custom_role!("Rewards lead #{SecureRandom.hex(3)}", "current.members" => "view")
      patch "/api/v1/admin/staff_roles/#{role.id}", params: { permissions: { "current.member_export" => "view" } }.to_json,
                                                    headers: owner_h
      expect(response).to have_http_status(:unprocessable_content)
      expect(role.reload.permission_levels).to eq("current.members" => "view")

      post "/api/v1/admin/staff_roles", params: { copy_from_role_id: StaffRoleDefaults.owner_role.id }.to_json, headers: owner_h
      expect(response).to have_http_status(:created)
      copy = StaffRole.find(response.parsed_body.dig("staff_role", "id"))
      expect(copy.owner?).to be(false)
      holder = staff_with_roles!(copy)
      export(holder)
      refused_as_owner_only
      get "/api/v1/admin/rewards_report", headers: staff_headers(holder, mfa: true)
      expect(response.parsed_body["can_export_members"]).to be(false)
    end

    it "refuses branch- and store-scoped staff (and the Owner role can't be scoped at all)" do
      island = Branch.create!(slug: "spec-export-island", name: "Spec Export Island", territory_code: "GU", timezone: "Pacific/Guam")
      store = shop_store!(slug: "spec-export-store")
      expect { staff_with_roles!([ "owner", { branch: island } ]) }.to raise_error(ActiveRecord::RecordInvalid)
      expect { staff_with_roles!([ "owner", { store: store } ]) }.to raise_error(ActiveRecord::RecordInvalid)

      export(staff_with_roles!([ "island-manager", { branch: island } ]))
      refused_as_owner_only
      export(staff_with_roles!([ "pickup-staff", { store: store } ]))
      refused_as_owner_only
    end

    it "refuses without a sign-in, a deactivated Owner, and an Owner without two-step sign-in when it's required" do
      get "/api/v1/admin/members/export.csv"
      expect(response).to have_http_status(:unauthorized)
      expect(response.headers["Cache-Control"]).to include("no-store")

      export(staff_with_roles!("owner", deactivated: true))
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_deactivated")

      require_staff_mfa!
      get "/api/v1/admin/members/export.csv", headers: staff_headers(owner, mfa: false)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("staff_mfa_required")
      expect(AuditLog.where(action: "member.exported").count).to eq(0)
      export(owner)
      expect(response).to have_http_status(:ok)
    end
  end

  it "lists active and paused members with masked phones, consent, points and dates, and logs the download" do
    member = create_active_member!(demo_phone(81))
    member.update!(email: "spec-export@example.test", email_verified_at: Time.current,
                   email_marketing_opt_in: true, email_consent_at: Time.current)
    grant_points!(member, 40, brand: brand)
    paused = create_active_member!(demo_phone(82))
    paused.update!(status: "suspended", suspended_at: Time.current, suspended_reason: "Spec note never exported")
    closed = create_active_member!(demo_phone(83))
    closed.anonymize!

    export(owner)
    expect(response).to have_http_status(:ok)
    expect(response.headers["Content-Type"]).to start_with("text/csv")
    expect(response.headers["Content-Disposition"]).to include("attachment", "rewards-members-")
    expect(response.headers["Cache-Control"]).to include("no-store")
    expect(response.body.bytes.first(3)).to eq([ 0xEF, 0xBB, 0xBF ])

    header, *data = rows
    expect(header).to eq([ "Member code", "Phone", "Email confirmed", "Texts OK", "Emails OK", "Account", "Points",
                           "Joined (Guam)", "Last scan or redemption (Guam)" ])
    expect(data.size).to eq(2)
    row = data.find { |r| r[0] == member.public_reference }
    today = Time.current.in_time_zone("Pacific/Guam").to_date.iso8601
    expect(row[1..7]).to eq([ "•••-•••-#{demo_phone(81)[-4..]}", "Yes", "No", "Yes", "Active", "40", today ])
    expect(row[8]).to start_with(today)
    expect(data.find { |r| r[0] == paused.public_reference }[1..8])
      .to eq([ "•••-•••-#{demo_phone(82)[-4..]}", "No", "No", "No", "Paused", "0", today, "" ])

    expect(response.body).not_to include(demo_phone(81).delete_prefix("+1")[3, 3])
    expect(response.body).not_to include("spec-export@example.test")
    expect(response.body).not_to include("Spec note")
    expect(response.body).not_to match(/birth|dob/i)

    log = AuditLog.where(action: "member.exported").last
    expect(log.actor_staff_user_id).to eq(owner.id)
    expect(log.metadata_json).to include("row_count" => 2, "whole_numbers" => false)
  end

  it "includes whole phone numbers only when asked, and logs that it did" do
    create_active_member!(demo_phone(84))
    export(owner, "?phones=full")
    expect(response).to have_http_status(:ok)
    digits = demo_phone(84).delete_prefix("+1")
    expect(rows.last[1]).to eq("(#{digits[0, 3]}) #{digits[3, 3]}-#{digits[6, 4]}")
    expect(AuditLog.where(action: "member.exported").last.metadata_json).to include("whole_numbers" => true)

    # A number from outside the US keeps its "+", so the formula guard's apostrophe goes first.
    abroad = create_active_member!("+819000000000")
    export(owner, "?phones=full")
    row = response.body.split("\r\n").find { |line| line.start_with?("\"#{abroad.public_reference}\"") }
    expect(row.split(",")[1]).to eq("\"'+819000000000\"")

    export(owner, "?phones=yes")
    expect(rows[1][1]).to eq("•••-•••-#{demo_phone(84)[-4..]}")
  end

  it "allows five downloads an hour per person, then refuses without logging" do
    5.times do
      export(owner)
      expect(response).to have_http_status(:ok)
    end
    expect { export(owner) }.not_to(change { AuditLog.where(action: "member.exported").count })
    expect(response).to have_http_status(:too_many_requests)
    expect(response.headers["Retry-After"]).to eq("3600")
    expect(response.parsed_body["message"]).to eq("You've downloaded the member list 5 times in the last hour. Try again later.")

    travel 61.minutes do
      export(owner)
      expect(response).to have_http_status(:ok)
    end
  end

  it "streams the rows a batch at a time, one query per batch however many members" do
    stub_const("Api::V1::Admin::MemberExportsController::BATCH_SIZE", 2)
    5.times { |i| grant_points!(create_active_member!(demo_phone(85 + i)), 10, brand: brand) }

    batch_queries = capture_queries(matching: /consumer_accounts\.id > /) { export(owner) }
    expect(response).to have_http_status(:ok)
    expect(rows.size).to eq(6)
    expect(rows.drop(1).map { |r| r[6] }).to all(eq("10"))
    # Three full or partial batches, then one that comes back empty.
    expect(batch_queries.size).to eq(4)
    expect(capture_queries(matching: "reward_ledger_entries") { export(owner) }.size).to eq(4)
  end
end
