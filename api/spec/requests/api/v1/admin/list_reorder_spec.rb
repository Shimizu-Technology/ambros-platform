require "rails_helper"

# Admin UX slice 1d: staff reorder Leadership, Contact desks (per island), History and Community
# with one request per move, never by typing a number. Each endpoint takes the full new order and
# the order the admin was showing, refuses a stale list with 409 `list_changed`, writes one
# `<resource>.reordered` audit entry, and keeps the existing permission gates. Brands have no hand
# order: Featured first, then A to Z.
RSpec.describe "Admin list reordering", type: :request do
  before do
    configure_test_clerk_jwks!
    # db:seed adds synthetic rows to the shared test DB; each list here starts empty.
    LeadershipProfile.delete_all
    ContactDesk.delete_all
    HistoryMilestone.delete_all
    CommunityInitiative.delete_all
  end

  def headers_for(*role_slugs, branch: nil)
    sub = "user_reorder_#{SecureRandom.hex(4)}"
    staff = StaffUser.create!(clerk_user_id: sub, email: "#{sub}@example.test", full_name: "Synthetic Reorderer")
    role_slugs.each { |slug| LegacyStaffRoles.assign_role!(staff, slug, branch: branch) }
    auth_headers(build_staff_jwt(sub: sub))
  end

  let(:editor_headers) { headers_for("ambros-site-editor") }
  let(:read_only_headers) { headers_for("read-only") }

  def reorder(path, ids:, expected_ids:, headers: editor_headers, **extra)
    patch path, params: { ids: ids, expected_ids: expected_ids, **extra }, headers: headers, as: :json
  end

  def leader!(slug, position)
    LeadershipProfile.create!(slug: slug, name: "Synthetic #{slug}", title: "Title #{slug}", position: position)
  end

  describe "PATCH /api/v1/admin/leadership_profiles/reorder" do
    let!(:ana) { leader!("ana", 10) }
    let!(:ben) { leader!("ben", 20) }
    let!(:cy) { leader!("cy", 30) }
    let(:path) { "/api/v1/admin/leadership_profiles/reorder" }

    it "saves the new order in one request, writes one audit entry, and the public row follows it" do
      expect do
        reorder(path, ids: [ cy.id, ana.id, ben.id ], expected_ids: [ ana.id, ben.id, cy.id ])
      end.to change(AuditLog, :count).by(1)

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["leadership_profiles"].map { |p| p["slug"] }).to eq(%w[cy ana ben])
      expect([ cy, ana, ben ].map { |p| p.reload.position }).to eq([ 10, 20, 30 ])

      audit = AuditLog.order(:id).last
      expect(audit.action).to eq("leadership_profile.reordered")
      expect(audit.target_type).to eq("LeadershipProfile")
      expect(audit.metadata_json).to include("before_ids" => [ ana.id, ben.id, cy.id ],
                                             "after_ids" => [ cy.id, ana.id, ben.id ], "count" => 3)
      # Names stay out of the audit log.
      expect(audit.metadata_json.to_json).not_to include("Synthetic")

      get "/api/v1/public/leadership_profiles"
      expect(response.parsed_body["leadership_profiles"].map { |p| p["slug"] }).to eq(%w[cy ana ben])
    end

    it "answers 409 list_changed in plain words when the list moved meanwhile, and changes nothing" do
      # Tab 1 moves Cy to the top.
      reorder(path, ids: [ cy.id, ana.id, ben.id ], expected_ids: [ ana.id, ben.id, cy.id ])
      expect(response).to have_http_status(:ok)

      # Tab 2 still shows the old order and moves Ben down.
      expect do
        reorder(path, ids: [ ana.id, cy.id, ben.id ], expected_ids: [ ana.id, ben.id, cy.id ])
      end.not_to change(AuditLog, :count)

      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body).to include(
        "code" => "list_changed",
        "message" => "Someone else changed this list at the same time. We reloaded it, so check the order and try again."
      )
      expect(LeadershipProfile.ordered.pluck(:slug)).to eq(%w[cy ana ben])
    end

    it "answers 409 when someone added or removed a leader meanwhile" do
      dee = leader!("dee", 40)
      reorder(path, ids: [ ben.id, ana.id, cy.id ], expected_ids: [ ana.id, ben.id, cy.id ])
      expect(response).to have_http_status(:conflict)

      reorder(path, ids: [ dee.id, cy.id, ben.id, ana.id ], expected_ids: [ ana.id, ben.id, cy.id, dee.id ])
      expect(response).to have_http_status(:ok)

      ben.destroy!
      reorder(path, ids: [ ana.id, cy.id, dee.id ], expected_ids: [ dee.id, cy.id, ben.id, ana.id ])
      expect(response).to have_http_status(:conflict)
    end

    it "refuses more than 10,000 ids before reading them, with a plain 422" do
      too_many = (1..10_001).to_a
      reorder(path, ids: too_many, expected_ids: [ ana.id, ben.id, cy.id ])
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body).to include("code" => "invalid_order",
                                              "message" => "That new order didn't come through. Reload the page and try again.")
      reorder(path, ids: [ cy.id, ana.id, ben.id ], expected_ids: too_many)
      expect(response).to have_http_status(:unprocessable_content)
      expect(LeadershipProfile.ordered.pluck(:slug)).to eq(%w[ana ben cy])
    end

    it "answers 409 list_changed (not 422) when the list shrank by more than 50 since it was shown" do
      shown = [ ana.id, ben.id, cy.id ] + (1..60).map { |n| leader!("gone-#{n}", 100 + n).id }
      LeadershipProfile.where(id: shown.last(60)).delete_all
      reorder(path, ids: shown.reverse, expected_ids: shown)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("list_changed")
    end

    it "refuses an order that is not the same leaders, or is malformed" do
      reorder(path, ids: [ ana.id, ben.id ], expected_ids: [ ana.id, ben.id, cy.id ])
      expect(response).to have_http_status(:conflict)

      [ [ ana.id, ana.id, cy.id ], "1,2,3", [ "x", ben.id, cy.id ], [ -1, ben.id, cy.id ] ].each do |bad|
        reorder(path, ids: bad, expected_ids: [ ana.id, ben.id, cy.id ])
        expect(response).to have_http_status(:unprocessable_content)
        expect(response.parsed_body["code"]).to eq("invalid_order")
      end
      expect(LeadershipProfile.ordered.pluck(:slug)).to eq(%w[ana ben cy])
    end

    it "writes no audit entry when nothing moved" do
      expect do
        reorder(path, ids: [ ana.id, ben.id, cy.id ], expected_ids: [ ana.id, ben.id, cy.id ])
      end.not_to change(AuditLog, :count)
      expect(response).to have_http_status(:ok)
    end

    it "keeps the existing gates: view-only staff get 403, signed-out visitors 401" do
      reorder(path, ids: [ cy.id, ana.id, ben.id ], expected_ids: [ ana.id, ben.id, cy.id ], headers: read_only_headers)
      expect(response).to have_http_status(:forbidden)

      patch path, params: { ids: [ cy.id, ana.id, ben.id ], expected_ids: [ ana.id, ben.id, cy.id ] }, as: :json
      expect(response).to have_http_status(:unauthorized)
      expect(LeadershipProfile.ordered.pluck(:slug)).to eq(%w[ana ben cy])
    end

    it "puts a new leader at the end and ignores a typed position" do
      post "/api/v1/admin/leadership_profiles",
           params: { leadership_profile: { slug: "new-leader", name: "Synthetic New", title: "Title", position: 0 } },
           headers: editor_headers, as: :json
      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("leadership_profile", "position")).to eq(40)

      patch "/api/v1/admin/leadership_profiles/#{ana.id}",
            params: { leadership_profile: { position: 999 } }, headers: editor_headers, as: :json
      expect(ana.reload.position).to eq(10)
      expect(LeadershipProfile.ordered.pluck(:slug)).to eq(%w[ana ben cy new-leader])
    end

    it "keeps appending past 100,000, so a long-lived list never refuses a new leader" do
      cy.update_columns(position: 100_000)
      post "/api/v1/admin/leadership_profiles",
           params: { leadership_profile: { slug: "late-leader", name: "Synthetic Late", title: "Title" } },
           headers: editor_headers, as: :json
      expect(response).to have_http_status(:created)
      expect(response.parsed_body.dig("leadership_profile", "position")).to eq(100_010)
    end
  end

  describe "PATCH /api/v1/admin/contact_desks/reorder (per island)" do
    let!(:guam) do
      Branch.create!(slug: "guam-reorder-spec", name: "Guam Reorder Spec", territory_code: "GU",
                     timezone: "Pacific/Guam", sort_order: 1, active: true)
    end
    let!(:saipan) do
      Branch.create!(slug: "saipan-reorder-spec", name: "Saipan Reorder Spec", territory_code: "MP",
                     timezone: "Pacific/Saipan", sort_order: 2, active: true)
    end
    let!(:g1) { ContactDesk.create!(slug: "g1", name: "Guam one", branch: guam, email: "g1@example.test", position: 10) }
    let!(:g2) { ContactDesk.create!(slug: "g2", name: "Guam two", branch: guam, email: "g2@example.test", position: 20) }
    let!(:s1) { ContactDesk.create!(slug: "s1", name: "Saipan one", branch: saipan, email: "s1@example.test", position: 10) }
    let!(:s2) { ContactDesk.create!(slug: "s2", name: "Saipan two", branch: saipan, email: "s2@example.test", position: 20) }
    let(:path) { "/api/v1/admin/contact_desks/reorder" }
    let(:saipan_manager_headers) { headers_for("island-manager", branch: saipan) }

    it "reorders one island's desks, audits it against the island, and /contact follows" do
      expect do
        reorder(path, branch_id: saipan.id, ids: [ s2.id, s1.id ], expected_ids: [ s1.id, s2.id ],
                      headers: saipan_manager_headers)
      end.to change(AuditLog, :count).by(1)

      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["contact_desks"].map { |d| d["slug"] }).to eq(%w[s2 s1])
      audit = AuditLog.order(:id).last
      expect(audit.action).to eq("contact_desk.reordered")
      expect([ audit.target_type, audit.target_id ]).to eq([ "Branch", saipan.id.to_s ])
      expect(audit.metadata_json).to include("branch_id" => saipan.id, "after_ids" => [ s2.id, s1.id ])

      get "/api/v1/public/contact_desks"
      expect(response.parsed_body["contact_desks"].map { |d| d["slug"] }).to eq(%w[g1 g2 s2 s1])
    end

    it "keeps an island manager to their own island" do
      reorder(path, branch_id: guam.id, ids: [ g2.id, g1.id ], expected_ids: [ g1.id, g2.id ],
                    headers: saipan_manager_headers)
      expect(response).to have_http_status(:forbidden)
      expect(response.parsed_body["code"]).to eq("branch_scope_forbidden")
      expect(ContactDesk.where(branch: guam).order(:position).pluck(:slug)).to eq(%w[g1 g2])
    end

    it "refuses desks from another island in the list" do
      reorder(path, branch_id: guam.id, ids: [ s1.id, g1.id ], expected_ids: [ g1.id, g2.id ])
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("list_changed")
    end

    it "answers 404 for an unknown island" do
      reorder(path, branch_id: 0, ids: [ g1.id ], expected_ids: [ g1.id ])
      expect(response).to have_http_status(:not_found)
      reorder(path, branch_id: 3_000_000_000, ids: [ g1.id ], expected_ids: [ g1.id ])
      expect(response).to have_http_status(:not_found)
    end

    it "keeps each island's desks together when two islands share a sort order" do
      saipan.update_columns(sort_order: guam.sort_order)
      g1.update_columns(position: 100)
      g2.update_columns(position: 110)
      s1.update_columns(position: 20)
      s2.update_columns(position: 30)
      get "/api/v1/admin/contact_desks", headers: editor_headers
      expect(response.parsed_body["contact_desks"].map { |d| d["slug"] }).to eq(%w[g1 g2 s1 s2])
    end

    it "keeps appending desks past 100,000 on an island" do
      g2.update_columns(position: 100_000)
      post "/api/v1/admin/contact_desks",
           params: { contact_desk: { slug: "g-late", name: "Guam late", branch_id: guam.id, email: "late@example.test" } },
           headers: editor_headers, as: :json
      expect(response).to have_http_status(:created)
      expect(ContactDesk.find_by!(slug: "g-late").position).to eq(100_010)
    end

    it "answers 422, never 500, for a desk saved on an island id that doesn't exist (even past int4)" do
      [ 999_999, 3_000_000_000 ].each do |bad_branch|
        post "/api/v1/admin/contact_desks",
             params: { contact_desk: { slug: "nowhere-#{bad_branch}", name: "Nowhere", branch_id: bad_branch,
                                       email: "nowhere@example.test" } },
             headers: editor_headers, as: :json
        expect(response).to have_http_status(:unprocessable_content)

        patch "/api/v1/admin/contact_desks/#{g1.id}", params: { contact_desk: { branch_id: bad_branch } },
                                                       headers: editor_headers, as: :json
        expect(response).to have_http_status(:unprocessable_content)
      end
      expect(g1.reload.branch_id).to eq(guam.id)
    end

    it "adds a new desk, or a desk moved to another island, at the end of that island's list" do
      post "/api/v1/admin/contact_desks",
           params: { contact_desk: { slug: "g3", name: "Guam three", branch_id: guam.id, email: "g3@example.test", position: 0 } },
           headers: editor_headers, as: :json
      expect(response).to have_http_status(:created)
      expect(ContactDesk.where(branch: guam).order(:position, :id).pluck(:slug)).to eq(%w[g1 g2 g3])

      patch "/api/v1/admin/contact_desks/#{g1.id}", params: { contact_desk: { branch_id: saipan.id } },
                                                     headers: editor_headers, as: :json
      expect(response).to have_http_status(:ok)
      expect(ContactDesk.where(branch: saipan).order(:position, :id).pluck(:slug)).to eq(%w[s1 s2 g1])
    end
  end

  describe "PATCH /api/v1/admin/history_milestones/reorder" do
    def stop!(slug, order)
      HistoryMilestone.create!(year_label: slug, era_slug: slug, stop_location: "Island Hub", title: "Stop #{slug}",
                               body: "Synthetic stop.", sort_order: order)
    end

    let!(:early) { stop!("1950", 10) }
    let!(:middle) { stop!("1970", 20) }
    let!(:late) { stop!("1990", 30) }

    it "saves the timeline order in one request with one audit entry, and the public timeline follows" do
      expect do
        reorder("/api/v1/admin/history_milestones/reorder", ids: [ middle.id, early.id, late.id ],
                                                            expected_ids: [ early.id, middle.id, late.id ])
      end.to change(AuditLog, :count).by(1)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["history_milestones"].map { |m| m["era_slug"] }).to eq(%w[1970 1950 1990])
      expect(AuditLog.order(:id).last.action).to eq("history_milestone.reordered")

      get "/api/v1/public/history_milestones"
      expect(response.parsed_body["history_milestones"].map { |m| m["era_slug"] }).to eq(%w[1970 1950 1990])
    end

    it "still adds a stop after one sitting at the int4 limit, last in the timeline" do
      late.update_columns(sort_order: 2_147_483_647)
      post "/api/v1/admin/history_milestones",
           params: { year_label: "2020", era_slug: "2020-new", stop_location: "Island Hub", title: "Stop 2020",
                     body: "Synthetic stop." },
           headers: editor_headers, as: :json
      expect(response).to have_http_status(:created)
      expect(HistoryMilestone.admin_ordered.pluck(:era_slug)).to eq(%w[1950 1970 1990 2020-new])
      expect(HistoryMilestone.find_by!(era_slug: "2020-new").sort_order).to eq(2_147_483_647)

      # The next reorder renumbers the whole timeline.
      seen = HistoryMilestone.admin_ordered.pluck(:id)
      reorder("/api/v1/admin/history_milestones/reorder", ids: seen.reverse, expected_ids: seen)
      expect(response).to have_http_status(:ok)
      expect(HistoryMilestone.admin_ordered.pluck(:sort_order)).to eq([ 10, 20, 30, 40 ])
    end

    it "answers 409 list_changed for a stale order and 403 for view-only staff" do
      reorder("/api/v1/admin/history_milestones/reorder", ids: [ late.id, early.id, middle.id ],
                                                          expected_ids: [ middle.id, early.id, late.id ])
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("list_changed")

      reorder("/api/v1/admin/history_milestones/reorder", ids: [ late.id, early.id, middle.id ],
                                                          expected_ids: [ early.id, middle.id, late.id ],
                                                          headers: read_only_headers)
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "PATCH /api/v1/admin/community_initiatives/reorder" do
    def initiative!(slug, order)
      CommunityInitiative.create!(slug: slug, title: "Initiative #{slug}", body: "Synthetic.", sort_order: order)
    end

    let!(:first) { initiative!("first", 10) }
    let!(:second) { initiative!("second", 20) }

    it "saves the order with one audit entry, the public list follows, and new ones go last" do
      expect do
        reorder("/api/v1/admin/community_initiatives/reorder", ids: [ second.id, first.id ],
                                                               expected_ids: [ first.id, second.id ])
      end.to change(AuditLog, :count).by(1)
      expect(response).to have_http_status(:ok)
      expect(AuditLog.order(:id).last.action).to eq("community_initiative.reordered")

      get "/api/v1/public/community_initiatives"
      expect(response.parsed_body["community_initiatives"].map { |i| i["slug"] }).to eq(%w[second first])

      post "/api/v1/admin/community_initiatives",
           params: { community_initiative: { slug: "third", title: "Third", body: "Synthetic.", sort_order: -50 } },
           headers: editor_headers, as: :json
      expect(response).to have_http_status(:created)
      expect(CommunityInitiative.order(:sort_order, :id).pluck(:slug)).to eq(%w[second first third])
    end

    it "reorders a list longer than 500 items (creation has no cap, so neither does reorder)" do
      now = Time.current
      CommunityInitiative.insert_all(
        (1..499).map do |n|
          { slug: "bulk-#{n}", title: "Bulk #{n}", body: "Synthetic.", sort_order: 1000 + n, active: true,
            created_at: now, updated_at: now }
        end
      )
      seen = CommunityInitiative.order(:sort_order, :id).pluck(:id)
      expect(seen.size).to eq(501)
      reorder("/api/v1/admin/community_initiatives/reorder", ids: seen.reverse, expected_ids: seen)
      expect(response).to have_http_status(:ok)
      expect(CommunityInitiative.order(:sort_order, :id).pluck(:id)).to eq(seen.reverse)
    end

    it "answers 409 list_changed for a stale order and 403 for view-only staff" do
      reorder("/api/v1/admin/community_initiatives/reorder", ids: [ first.id, second.id ],
                                                             expected_ids: [ second.id, first.id ])
      expect(response).to have_http_status(:conflict)

      reorder("/api/v1/admin/community_initiatives/reorder", ids: [ second.id, first.id ],
                                                             expected_ids: [ first.id, second.id ], headers: read_only_headers)
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "Brands: Featured first, then A to Z (no hand order)" do
    let!(:category) do
      BrandCategory.find_or_create_by!(slug: "non-alcoholic") do |c|
        c.name = "Synthetic Non-Alcoholic"
        c.regulated_category = false
        c.sort_order = 40
      end
    end

    def brand!(slug, name, featured: false, sort_order: 0)
      Brand.create!(brand_category: category, slug: slug, name: name, featured: featured, sort_order: sort_order,
                    active: true)
    end

    before do
      brand!("zz-reorder-zeta", "Zeta Reorder Spec", sort_order: 1)
      brand!("zz-reorder-alpha", "alpha Reorder Spec", sort_order: 99)
      brand!("zz-reorder-mango", "Mango Reorder Spec", featured: true, sort_order: 50)
      brand!("zz-reorder-beta", "Beta Reorder Spec", sort_order: 2)
    end

    let(:expected) { %w[zz-reorder-mango zz-reorder-alpha zz-reorder-beta zz-reorder-zeta] }

    def spec_slugs(list)
      list.map { |b| b["slug"] }.select { |slug| slug.start_with?("zz-reorder-") }
    end

    it "orders the public directory and the admin list the same way, whatever sort_order holds" do
      get "/api/v1/public/brands"
      expect(spec_slugs(response.parsed_body["brands"])).to eq(expected)

      get "/api/v1/admin/brands", headers: editor_headers
      expect(spec_slugs(response.parsed_body["brands"])).to eq(expected)
    end

    it "ignores a sort_order sent by the admin" do
      mango = Brand.find_by!(slug: "zz-reorder-mango")
      patch "/api/v1/admin/brands/#{mango.id}", params: { brand: { sort_order: 7 } }, headers: editor_headers, as: :json
      expect(response).to have_http_status(:ok)
      expect(mango.reload.sort_order).to eq(50)
    end
  end
end
