require "rails_helper"

# Request-matrix parity (spec §3a "Migration with parity", level 2).
#
# Every admin endpoint and action, called by one staff member per legacy role, records its HTTP
# status plus a small fingerprint of the response (collection sizes and scope flags). The golden
# file was recorded on the five-role code before p2.09 changed anything; after the migration the
# same matrix must hold for the migrated users.
#
# The golden file is the legacy baseline and is never re-recorded on migrated code (recording
# there would bake the intended homepage widening into the baseline). To re-record on purpose,
# check out the five-role commit (44a7355) and run: RBAC_PARITY_RECORD=1 bundle exec rspec <this file>
RSpec.describe "Admin RBAC request-matrix parity", type: :request do
  GOLDEN_PATH = Rails.root.join("spec/fixtures/rbac_parity/request_matrix.json")

  PERSONAS = %w[
    super_admin
    hr_manager_global
    hr_manager_guam
    marketing
    branch_manager_saipan
    rewards_ops_all_stores
    rewards_ops_store_a
    no_role
  ].freeze

  let!(:guam) do
    Branch.find_or_create_by!(slug: "parity-guam") do |b|
      b.name = "Parity Guam"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:saipan) do
    Branch.find_or_create_by!(slug: "parity-saipan") do |b|
      b.name = "Parity Saipan"
      b.territory_code = "MP"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:store_a) { PickupStore.create!(slug: "parity-store-a", name: "Parity Store A", village: "Tamuning") }
  let!(:store_b) { PickupStore.create!(slug: "parity-store-b", name: "Parity Store B", village: "Dededo") }

  let!(:media) do
    MediaAsset.create!(object_key: "parity/photo.jpg", alt_text: "Synthetic parity photo",
                       license_status: "licensed", usage_scope: "open_corporate")
  end
  let!(:milestone) do
    HistoryMilestone.create!(year_label: "1949", era_slug: "parity-era", stop_location: "Hagatna",
                             title: "Parity milestone", body: "Synthetic body", sort_order: 1)
  end
  let!(:leader) { LeadershipProfile.create!(slug: "parity-leader", name: "Synthetic Leader", title: "Synthetic Title", position: 1) }
  let!(:guam_desk) { ContactDesk.create!(slug: "parity-guam-desk", name: "Guam Desk", branch: guam, uses_main_line: true, position: 1) }
  let!(:saipan_desk) { ContactDesk.create!(slug: "parity-saipan-desk", name: "Saipan Desk", branch: saipan, uses_main_line: true, position: 2) }
  let!(:initiative) { CommunityInitiative.create!(slug: "parity-initiative", title: "Parity initiative", body: "Synthetic body", sort_order: 1) }
  let!(:ambros_event) { create_event("parity-ambros-event", "ambros") }
  let!(:current_event) { create_event("parity-current-event", "current") }
  let!(:both_event) { create_event("parity-both-event", "both") }
  let!(:global_announcement) { create_announcement("Global parity", nil) }
  let!(:guam_announcement) { create_announcement("Guam parity", guam) }
  let!(:saipan_announcement) { create_announcement("Saipan parity", saipan) }
  let!(:category) do
    BrandCategory.find_or_create_by!(slug: "beer") do |c|
      c.name = "Beer"
      c.regulated_category = true
    end
  end
  let!(:brand) { Brand.create!(slug: "parity-lager", name: "Parity Lager", brand_category: category) }
  let!(:spare_brand) { Brand.create!(slug: "parity-spare", name: "Parity Spare", brand_category: category) }
  let!(:guam_inquiry) { create_inquiry(guam, "new_account") }
  let!(:saipan_inquiry) { create_inquiry(saipan, "general") }
  let!(:global_template) { create_template("parity-global-template", nil) }
  let!(:guam_template) { create_template("parity-guam-template", guam) }
  let!(:saipan_template) { create_template("parity-saipan-template", saipan) }
  let!(:guam_job) { JobPosting.create!(branch: guam, slug: "parity-guam-job", title: "Guam Job", employment_type: "full_time", summary: "Synthetic", status: "open") }
  let!(:saipan_job) { JobPosting.create!(branch: saipan, slug: "parity-saipan-job", title: "Saipan Job", employment_type: "full_time", summary: "Synthetic", status: "open") }
  let!(:guam_spare_job) { JobPosting.create!(branch: guam, slug: "parity-guam-spare", title: "Guam Spare", employment_type: "full_time", summary: "Synthetic", status: "draft") }
  let!(:saipan_spare_job) { JobPosting.create!(branch: saipan, slug: "parity-saipan-spare", title: "Saipan Spare", employment_type: "full_time", summary: "Synthetic", status: "draft") }
  let!(:guam_application) { create_application(guam_job, guam) }
  let!(:saipan_application) { create_application(saipan_job, saipan) }
  let!(:storage) { PrivateDocumentStorage::MemoryAdapter.new }
  let!(:guam_document) do
    key = "resumes/#{guam_application.id}/parity.pdf"
    storage.put_object(key: key, body: "%PDF-1.4 parity".b, content_type: "application/pdf")
    JobApplicationDocument.create!(
      job_application: guam_application, branch: guam, storage_key: key,
      original_filename: "Synthetic.pdf", content_type: "application/pdf", byte_size: 10,
      sha256_checksum: Digest::SHA256.hexdigest("x"), verified_magic_bytes_at: Time.current
    )
  end
  let!(:qr_batch) do
    RewardQrBatch.create!(brand: brand, label: "Parity batch", points_value: 10, codes_count: 3,
                          expires_at: 30.days.from_now, pdf_generated_at: Time.current)
  end
  let!(:target_staff) do
    user = StaffUser.create!(email: "parity-target@example.test", full_name: "Synthetic Target")
    ParityStaff.assign!(user, "marketing")
    user
  end

  before do
    configure_test_clerk_jwks!
    PrivateDocumentStorage.adapter = storage
    # The golden matrix was recorded while two-step sign-in was always enforced; the Owner switch
    # (off by default since staff_security_settings) is turned on so the baseline still holds.
    require_staff_mfa!
  end

  def create_event(slug, scope)
    CuratedEvent.create!(slug: slug, title: slug.titleize, site_scope: scope, timezone: "Pacific/Guam",
                         starts_at: 10.days.from_now, summary: "Synthetic", source_kind: "curated")
  end

  def create_announcement(title, branch)
    Announcement.create!(title: title, body: "Synthetic", branch: branch, timezone: "Pacific/Guam", starts_at: 1.day.ago)
  end

  def create_inquiry(branch, kind)
    Inquiry.create!(kind: kind, branch: branch, contact_name: "Synthetic Buyer",
                    contact_email: "buyer-#{SecureRandom.hex(3)}@example.test", message: "Synthetic parity inquiry")
  end

  def create_template(slug, branch)
    ApplicationFormTemplate.create!(
      branch: branch, slug: slug, name: slug.titleize,
      fields_json: [ { "key" => "ready", "label" => "Ready to start?", "field_type" => "yes_no", "required" => true } ]
    )
  end

  def create_application(job, branch)
    JobApplication.create!(
      job_posting: job, branch: branch, applicant_full_name: "Synthetic Applicant",
      applicant_email: "applicant-#{SecureRandom.hex(3)}@example.test", applicant_phone: "+1 (671) 000-0000",
      answers_json: [], consent_attested: true, consent_attested_at: Time.current,
      privacy_notice_version: "2026-12-v1", retain_until: 12.months.from_now
    )
  end

  def build_persona(persona)
    user = StaffUser.create!(clerk_user_id: "parity_#{persona}", email: "parity-#{persona.tr('_', '-')}@example.test",
                             full_name: "Synthetic #{persona}")
    case persona
    when "super_admin" then ParityStaff.assign!(user, "super_admin")
    when "hr_manager_global" then ParityStaff.assign!(user, "hr_manager")
    when "hr_manager_guam" then ParityStaff.assign!(user, "hr_manager", branch: guam)
    when "marketing" then ParityStaff.assign!(user, "marketing")
    when "branch_manager_saipan" then ParityStaff.assign!(user, "branch_manager", branch: saipan)
    when "rewards_ops_all_stores" then ParityStaff.assign!(user, "rewards_ops")
    when "rewards_ops_store_a" then ParityStaff.assign!(user, "rewards_ops", pickup_store: store_a)
    when "no_role" then nil
    end
    user.reload
  end

  # Counts only this spec's own fixture rows, so seeded data (CI runs db:prepare, which seeds)
  # never changes a fingerprint.
  def size(body, key)
    return nil unless body.is_a?(Hash) && body[key].is_a?(Array)

    ids = fixture_ids.fetch(key)
    body[key].count { |item| ids.include?(item["id"]) }
  end

  def fixture_ids
    templates = [ global_template, guam_template, saipan_template ].map(&:id)
    brands = [ brand, spare_brand ].map(&:id)
    {
      "history_milestones" => [ milestone.id ],
      "leadership_profiles" => [ leader.id ],
      "contact_desks" => [ guam_desk, saipan_desk ].map(&:id),
      "branches" => [ guam, saipan ].map(&:id),
      "media_assets" => [ media.id ],
      "community_initiatives" => [ initiative.id ],
      "curated_events" => [ ambros_event, current_event, both_event ].map(&:id),
      "announcements" => [ global_announcement, guam_announcement, saipan_announcement ].map(&:id),
      "brand_categories" => [ category.id ],
      "brands" => brands,
      "eligible_brands" => brands,
      "inquiries" => [ guam_inquiry, saipan_inquiry ].map(&:id),
      "assignable_staff" => [ @persona_user&.id, target_staff.id ].compact,
      "application_form_templates" => templates,
      "templates" => templates,
      "job_postings" => [ guam_job, saipan_job, guam_spare_job, saipan_spare_job ].map(&:id),
      "job_applications" => [ guam_application, saipan_application ].map(&:id),
      "reward_qr_batches" => [ qr_batch.id ]
    }
  end

  # Each row: [key, method, path, params, fingerprint]. Fingerprints only read the response body.
  def matrix_rows
    a = "/api/v1/admin"
    [
      [ "me.show", :get, "#{a}/me", nil, ->(b) { { sections: Array(b["permitted_sections"]).reject { |s| ParityStaff::NEW_SECTIONS.include?(s) }.sort, mfa_required: b["mfa_required"] } } ],
      [ "site_settings.show", :get, "#{a}/site_settings", nil, nil ],
      [ "site_settings.update_legal_copy", :patch, "#{a}/site_settings", { site_settings: { terms_markdown: "# Parity terms" } }, nil ],
      [ "homepage.show", :get, ParityStaff.homepage_path, nil, nil ],
      [ "homepage.update", :patch, ParityStaff.homepage_path, ParityStaff.homepage_params(hero_headline: "Parity headline"), nil ],
      [ "history_milestones.index", :get, "#{a}/history_milestones", nil, ->(b) { size(b, "history_milestones") } ],
      [ "history_milestones.create", :post, "#{a}/history_milestones", { year_label: "1950", era_slug: "parity-new", stop_location: "Asan", title: "New", body: "Synthetic", sort_order: 2 }, nil ],
      [ "history_milestones.update", :patch, "#{a}/history_milestones/#{milestone.id}", { title: "Edited" }, nil ],
      [ "history_milestones.destroy", :delete, "#{a}/history_milestones/#{milestone.id}", nil, nil ],
      [ "leadership_profiles.index", :get, "#{a}/leadership_profiles", nil, ->(b) { size(b, "leadership_profiles") } ],
      [ "leadership_profiles.create", :post, "#{a}/leadership_profiles", { slug: "parity-new-leader", name: "Synthetic New", title: "Synthetic", position: 2 }, nil ],
      [ "leadership_profiles.update", :patch, "#{a}/leadership_profiles/#{leader.id}", { title: "Edited" }, nil ],
      [ "leadership_profiles.destroy", :delete, "#{a}/leadership_profiles/#{leader.id}", nil, nil ],
      [ "contact_desks.index", :get, "#{a}/contact_desks", nil, ->(b) { { desks: size(b, "contact_desks"), branches: size(b, "branches"), all: b["can_manage_all_branches"] } } ],
      [ "contact_desks.create_guam", :post, "#{a}/contact_desks", { slug: "parity-new-guam", name: "New Guam", branch_id: guam.id, uses_main_line: true, position: 3 }, nil ],
      [ "contact_desks.create_saipan", :post, "#{a}/contact_desks", { slug: "parity-new-saipan", name: "New Saipan", branch_id: saipan.id, uses_main_line: true, position: 4 }, nil ],
      [ "contact_desks.update_guam", :patch, "#{a}/contact_desks/#{guam_desk.id}", { name: "Edited" }, nil ],
      [ "contact_desks.update_saipan", :patch, "#{a}/contact_desks/#{saipan_desk.id}", { name: "Edited" }, nil ],
      [ "contact_desks.move_saipan_to_guam", :patch, "#{a}/contact_desks/#{saipan_desk.id}", { branch_id: guam.id }, nil ],
      [ "contact_desks.destroy_saipan", :delete, "#{a}/contact_desks/#{saipan_desk.id}", nil, nil ],
      [ "media_assets.index", :get, "#{a}/media_assets", nil, ->(b) { size(b, "media_assets") } ],
      [ "media_assets.create", :post, "#{a}/media_assets", { object_key: "parity/new.jpg", alt_text: "Synthetic", license_status: "licensed", usage_scope: "open_corporate" }, nil ],
      [ "media_assets.update", :patch, "#{a}/media_assets/#{media.id}", { alt_text: "Edited" }, nil ],
      [ "community_initiatives.index", :get, "#{a}/community_initiatives", nil, ->(b) { size(b, "community_initiatives") } ],
      [ "community_initiatives.create", :post, "#{a}/community_initiatives", { slug: "parity-new-initiative", title: "New", body: "Synthetic", sort_order: 2 }, nil ],
      [ "community_initiatives.update", :patch, "#{a}/community_initiatives/#{initiative.id}", { title: "Edited" }, nil ],
      [ "community_initiatives.destroy", :delete, "#{a}/community_initiatives/#{initiative.id}", nil, nil ],
      [ "curated_events.index", :get, "#{a}/curated_events", nil, ->(b) { size(b, "curated_events") } ],
      [ "curated_events.create_ambros", :post, "#{a}/curated_events", event_params("parity-new-ambros", "ambros"), nil ],
      [ "curated_events.create_current", :post, "#{a}/curated_events", event_params("parity-new-current", "current"), nil ],
      [ "curated_events.create_both", :post, "#{a}/curated_events", event_params("parity-new-both", "both"), nil ],
      [ "curated_events.update_ambros", :patch, "#{a}/curated_events/#{ambros_event.id}", { title: "Edited" }, nil ],
      [ "curated_events.update_current", :patch, "#{a}/curated_events/#{current_event.id}", { title: "Edited" }, nil ],
      [ "curated_events.update_both", :patch, "#{a}/curated_events/#{both_event.id}", { title: "Edited" }, nil ],
      [ "curated_events.move_current_to_ambros", :patch, "#{a}/curated_events/#{current_event.id}", { site_scope: "ambros" }, nil ],
      [ "curated_events.destroy_current", :delete, "#{a}/curated_events/#{current_event.id}", nil, nil ],
      [ "branches.index", :get, "#{a}/branches", nil, ->(b) { { branches: size(b, "branches"), all: b["can_manage_all_branches"] } } ],
      [ "branches.show_guam", :get, "#{a}/branches/#{guam.id}", nil, nil ],
      [ "branches.show_saipan", :get, "#{a}/branches/#{saipan.id}", nil, nil ],
      [ "branches.update_guam", :patch, "#{a}/branches/#{guam.id}", { description: "Edited" }, nil ],
      [ "branches.update_saipan", :patch, "#{a}/branches/#{saipan.id}", { description: "Edited" }, ->(b) { b.dig("branch", "description") } ],
      [ "branches.update_saipan_hq_field", :patch, "#{a}/branches/#{saipan.id}", { name: "Renamed Saipan", description: "Edited" }, ->(b) { b.dig("branch", "name") } ],
      [ "announcements.index", :get, "#{a}/announcements", nil, ->(b) { { announcements: size(b, "announcements"), branches: size(b, "branches"), global: b["can_manage_global"] } } ],
      [ "announcements.create_global", :post, "#{a}/announcements", announcement_params(nil), nil ],
      [ "announcements.create_guam", :post, "#{a}/announcements", announcement_params(guam.id), nil ],
      [ "announcements.create_saipan", :post, "#{a}/announcements", announcement_params(saipan.id), nil ],
      [ "announcements.update_global", :patch, "#{a}/announcements/#{global_announcement.id}", { title: "Edited" }, nil ],
      [ "announcements.update_saipan", :patch, "#{a}/announcements/#{saipan_announcement.id}", { title: "Edited" }, nil ],
      [ "announcements.move_saipan_to_global", :patch, "#{a}/announcements/#{saipan_announcement.id}", { branch_id: nil }, nil ],
      [ "announcements.destroy_guam", :delete, "#{a}/announcements/#{guam_announcement.id}", nil, nil ],
      [ "brand_categories.index", :get, "#{a}/brand_categories", nil, ->(b) { size(b, "brand_categories") } ],
      [ "brand_categories.update", :patch, "#{a}/brand_categories/#{category.id}", { description: "Edited" }, nil ],
      [ "brands.index", :get, "#{a}/brands", nil, ->(b) { size(b, "brands") } ],
      [ "brands.show", :get, "#{a}/brands/#{brand.id}", nil, nil ],
      [ "brands.create", :post, "#{a}/brands", { brand_category_id: category.id, slug: "parity-new-brand", name: "Parity New" }, nil ],
      [ "brands.update", :patch, "#{a}/brands/#{brand.id}", { summary: "Edited" }, nil ],
      [ "brands.destroy", :delete, "#{a}/brands/#{spare_brand.id}", nil, nil ],
      [ "inquiries.index", :get, "#{a}/inquiries", nil, ->(b) { { inquiries: size(b, "inquiries"), branches: size(b, "branches"), assignable: size(b, "assignable_staff"), all: b["can_view_all_branches"] } } ],
      [ "inquiries.index_guam_filter", :get, "#{a}/inquiries?branch_id=#{guam.id}", nil, ->(b) { { inquiries: size(b, "inquiries"), assignable: size(b, "assignable_staff") } } ],
      [ "inquiries.show_guam", :get, "#{a}/inquiries/#{guam_inquiry.id}", nil, nil ],
      [ "inquiries.show_saipan", :get, "#{a}/inquiries/#{saipan_inquiry.id}", nil, nil ],
      [ "inquiries.update_guam", :patch, "#{a}/inquiries/#{guam_inquiry.id}", { status: "spam" }, nil ],
      [ "inquiries.update_saipan", :patch, "#{a}/inquiries/#{saipan_inquiry.id}", { status: "spam" }, nil ],
      [ "application_form_templates.index", :get, "#{a}/application_form_templates", nil, ->(b) { { templates: size(b, "application_form_templates"), branches: size(b, "branches"), global: b["can_manage_global"] } } ],
      [ "application_form_templates.create_global", :post, "#{a}/application_form_templates", template_params("parity-new-global", nil), nil ],
      [ "application_form_templates.create_guam", :post, "#{a}/application_form_templates", template_params("parity-new-guam", guam.id), nil ],
      [ "application_form_templates.create_saipan", :post, "#{a}/application_form_templates", template_params("parity-new-saipan", saipan.id), nil ],
      [ "application_form_templates.update_global", :patch, "#{a}/application_form_templates/#{global_template.id}", { description: "Edited" }, nil ],
      [ "application_form_templates.update_guam", :patch, "#{a}/application_form_templates/#{guam_template.id}", { description: "Edited" }, nil ],
      [ "application_form_templates.destroy_saipan", :delete, "#{a}/application_form_templates/#{saipan_template.id}", nil, nil ],
      [ "job_postings.index", :get, "#{a}/job_postings", nil, ->(b) { { jobs: size(b, "job_postings"), branches: size(b, "branches"), templates: size(b, "templates"), all: b["can_manage_all_branches"] } } ],
      [ "job_postings.create_guam", :post, "#{a}/job_postings", job_params("parity-new-guam-job", guam.id), nil ],
      [ "job_postings.create_saipan", :post, "#{a}/job_postings", job_params("parity-new-saipan-job", saipan.id), nil ],
      [ "job_postings.update_guam", :patch, "#{a}/job_postings/#{guam_job.id}", { title: "Edited" }, nil ],
      [ "job_postings.update_saipan", :patch, "#{a}/job_postings/#{saipan_job.id}", { title: "Edited" }, nil ],
      [ "job_postings.destroy_saipan", :delete, "#{a}/job_postings/#{saipan_spare_job.id}", nil, nil ],
      [ "job_applications.index", :get, "#{a}/job_applications", nil, ->(b) { size(b, "job_applications") } ],
      [ "job_applications.show_guam", :get, "#{a}/job_applications/#{guam_application.id}", nil, nil ],
      [ "job_applications.show_saipan", :get, "#{a}/job_applications/#{saipan_application.id}", nil, nil ],
      [ "job_applications.update_guam", :patch, "#{a}/job_applications/#{guam_application.id}", { status: "reviewing" }, nil ],
      [ "job_applications.update_saipan", :patch, "#{a}/job_applications/#{saipan_application.id}", { status: "reviewing" }, nil ],
      [ "job_application_documents.download_guam", :get, "#{a}/job_applications/#{guam_application.id}/documents/#{guam_document.id}/download", nil, nil ],
      [ "staff_users.index", :get, "#{a}/staff_users", nil, nil ],
      [ "staff_users.create", :post, "#{a}/staff_users", { email: "parity-invite@example.test", full_name: "Synthetic Invite", role_assignments: ParityStaff.assignment_params("marketing") }, nil ],
      [ "staff_users.update", :patch, "#{a}/staff_users/#{target_staff.id}", { full_name: "Synthetic Renamed", role_assignments: ParityStaff.assignment_params("branch_manager", branch_id: guam.id) }, nil ],
      [ "staff_users.resend_invite", :post, "#{a}/staff_users/#{target_staff.id}/resend_invite", nil, nil ],
      [ "staff_users.deactivate", :post, "#{a}/staff_users/#{target_staff.id}/deactivate", nil, nil ],
      [ "audit_logs.index", :get, "#{a}/audit_logs", nil, nil ],
      [ "reward_qr_batches.index", :get, "#{a}/reward_qr_batches", nil, ->(b) { { batches: size(b, "reward_qr_batches"), brands: size(b, "eligible_brands") } } ],
      [ "reward_qr_batches.create", :post, "#{a}/reward_qr_batches", { reward_qr_batch: { brand_id: brand.id, label: "New", points_value: 10, codes_count: 3, expires_on: (Time.current.in_time_zone("Pacific/Guam").to_date + 20).iso8601 } }, nil ],
      [ "reward_qr_batches.void", :post, "#{a}/reward_qr_batches/#{qr_batch.id}/void", nil, nil ]
    ]
  end

  def event_params(slug, scope)
    { slug: slug, title: "New", site_scope: scope, timezone: "Pacific/Guam", starts_at: 5.days.from_now.iso8601, summary: "Synthetic", source_kind: "curated" }
  end

  def announcement_params(branch_id)
    { title: "New", body: "Synthetic", branch_id: branch_id, timezone: "Pacific/Guam", starts_at: Time.current.iso8601 }
  end

  def template_params(slug, branch_id)
    { slug: slug, name: "New", branch_id: branch_id, fields_json: [ { key: "ready", label: "Ready?", field_type: "yes_no", required: true } ] }
  end

  def job_params(slug, branch_id)
    { slug: slug, title: "New", branch_id: branch_id, employment_type: "full_time", summary: "Synthetic", status: "draft" }
  end

  # Runs one request inside its own non-joinable transaction so every row sees the same fixture
  # world, exactly as a fresh example would.
  def isolated
    connection = ActiveRecord::Base.connection
    connection.begin_transaction(joinable: false, _lazy: false)
    yield
  ensure
    connection.rollback_transaction
  end

  def run_row(headers, (key, method, path, params, fingerprint))
    isolated do
      send(method, path, params: params, headers: headers, as: (params ? :json : nil))
      body = response.parsed_body rescue nil
      entry = { "status" => response.status }
      if fingerprint && response.status < 300
        entry["fingerprint"] = JSON.parse(fingerprint.call(body).to_json)
      end
      [ key, entry ]
    end
  end

  def record_persona(persona)
    user = build_persona(persona)
    @persona_user = user
    mfa_headers = auth_headers(build_staff_jwt(sub: user.clerk_user_id, mfa: true))
    plain_headers = auth_headers(build_staff_jwt(sub: user.clerk_user_id))
    results = {}
    results["me.show_without_mfa"] = isolated do
      get "/api/v1/admin/me", headers: plain_headers
      { "status" => response.status }
    end
    matrix_rows.each do |row|
      key, entry = run_row(mfa_headers, row)
      results[key] = entry
    end
    results
  end

  if ENV["RBAC_PARITY_RECORD"] == "1"
    # The golden matrix is the legacy five-role baseline from before p2.09, so it is never
    # re-recorded on this tree.
    it "refuses to record the golden matrix" do
      raise "Refusing to record: the golden matrix is the legacy five-role baseline. Record it on 44a7355."
    end
  else
    golden = JSON.parse(File.read(GOLDEN_PATH))

    PERSONAS.each do |persona|
      it "matches the golden allow/deny matrix for #{persona}" do
        actual = record_persona(persona)
        expected = golden.fetch(persona)
        ParityStaff::INTENDED_DIFFERENCES.fetch(persona, {}).each do |key, intended|
          expected = expected.merge(key => intended)
        end

        mismatches = expected.keys.union(actual.keys).filter_map do |key|
          next if expected[key] == actual[key]

          "#{key}: expected #{expected[key].inspect}, got #{actual[key].inspect}"
        end
        expect(mismatches).to be_empty, "#{persona} parity mismatches:\n#{mismatches.join("\n")}"
      end
    end

    it "lists exactly the intended differences: marketing gains ambros.homepage and needs two-step sign-in " \
       "(QR batches, slice Q6), island managers their own uploads and applications" do
      widened = ParityStaff::INTENDED_DIFFERENCES.flat_map do |persona, rows|
        rows.map { |key, entry| [ persona, key, golden.dig(persona, key, "status"), entry["status"] ] }
      end
      expect(widened).to contain_exactly(
        [ "marketing", "homepage.show", 403, 200 ],
        [ "marketing", "homepage.update", 403, 200 ],
        [ "marketing", "me.show_without_mfa", 200, 403 ],
        [ "marketing", "me.show", 200, 200 ],
        [ "branch_manager_saipan", "me.show_without_mfa", 200, 403 ],
        [ "branch_manager_saipan", "me.show", 200, 200 ],
        [ "branch_manager_saipan", "job_applications.index", 403, 200 ],
        [ "branch_manager_saipan", "job_applications.show_saipan", 403, 200 ],
        [ "branch_manager_saipan", "job_applications.update_saipan", 403, 200 ],
        [ "branch_manager_saipan", "media_assets.index", 403, 200 ]
      )
    end
  end
end
