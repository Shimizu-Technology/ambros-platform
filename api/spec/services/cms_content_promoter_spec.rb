require "rails_helper"

RSpec.describe CmsContentPromoter do
  let(:memory_storage) { CmsBundleStorage::MemoryAdapter.new }

  def collect_all_strings(node, acc = [])
    case node
    when Hash
      node.each do |k, v|
        acc << k.to_s
        collect_all_strings(v, acc)
      end
    when Array
      node.each { |item| collect_all_strings(item, acc) }
    when String
      acc << node
    end
    acc
  end

  before do
    CmsBundleStorage.adapter = memory_storage
  end

  it "exports ONLY allowlisted evergreen tables with ZERO PII/staff/campaign leakage, flags unpromoted media, and imports all job postings as draft" do
    # 1. Populate EVERY table in the database (evergreen + unpromoted media + campaigns + staff + PII + audit logs)
    licensed_open = MediaAsset.create!(
      object_key: "promote/open/licensed-hq.jpg",
      public_url: "https://media.shimizu-technology.com/promote/open/licensed-hq.jpg",
      alt_text: "Licensed HQ image",
      license_status: "licensed",
      usage_scope: "open_corporate",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false
    )
    ambros_official = MediaAsset.create!(
      object_key: "promote/open/official-crest.svg",
      public_url: "https://media.shimizu-technology.com/promote/open/official-crest.svg",
      alt_text: "Official crest",
      license_status: "ambros_official",
      usage_scope: "open_corporate",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false
    )
    placeholder_media = MediaAsset.create!(
      object_key: "promote/unpromoted/placeholder-hero.jpg",
      public_url: "https://media.shimizu-technology.com/promote/unpromoted/placeholder-hero.jpg",
      alt_text: "Placeholder archival photo",
      license_status: "placeholder",
      usage_scope: "archival_corporate",
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false
    )
    clearance_media = MediaAsset.create!(
      object_key: "promote/unpromoted/needs-clearance-logo.svg",
      public_url: "https://media.shimizu-technology.com/promote/unpromoted/needs-clearance-logo.svg",
      alt_text: "Unapproved supplier logo",
      license_status: "licensed",
      usage_scope: "gated_alcohol",
      depicts_alcohol_or_tobacco: true,
      needs_supplier_clearance: true
    )

    branch = Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Ambros Guam HQ"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
    branch.update!(crest_media: ambros_official, hero_media: placeholder_media)

    market = ServiceMarket.find_or_create_by!(slug: "fsm-yap") do |m|
      m.name = "Yap"
      m.region_group = "fsm"
      m.serving_branch = branch
    end

    store = PickupStore.find_or_create_by!(slug: "guam-tamuning-central") do |s|
      s.name = "Tamuning Pickup Point"
      s.village = "Tamuning"
    end

    beer_cat = BrandCategory.find_or_create_by!(slug: "beer") do |c|
      c.name = "Beer & Malt Beverages"
      c.regulated_category = true
    end
    na_cat = BrandCategory.find_or_create_by!(slug: "non-alcoholic") do |c|
      c.name = "Non-Alcoholic Beverages"
      c.regulated_category = false
    end

    evergreen_beer = Brand.create!(
      brand_category: beer_cat,
      slug: "promote-lager-01",
      name: "Promote Lager 01",
      supplier_name: "Promote Breweries",
      summary: "Evergreen gated lager.",
      age_gate_21: true,
      logo_media_asset: clearance_media,
      territory_slugs: [ branch.slug ],
      service_market_ids: [ market.id ],
      is_sample: false,
      active: true
    )
    _sample_na = Brand.create!(
      brand_category: na_cat,
      slug: "promote-sample-soda",
      name: "Sample Only Soda",
      age_gate_21: false,
      territory_slugs: [ branch.slug ],
      is_sample: true,
      active: true
    )

    milestone = HistoryMilestone.create!(
      era_slug: "promote-1949",
      year_label: "1949",
      stop_location: "East Hagatna",
      title: "Founding Milestone",
      body: "Evergreen heritage milestone.",
      media: placeholder_media,
      sort_order: 10
    )

    initiative = CommunityInitiative.create!(
      slug: "promote-irecycle",
      title: "Evergreen Recycling Initiative",
      metric_highlight: "11M+ Cans",
      body: "Community stewardship record.",
      media: licensed_open,
      sort_order: 10
    )

    template = ApplicationFormTemplate.create!(
      slug: "promote-standard-template",
      name: "Evergreen Application Template",
      fields_json: [
        {
          "key" => "work_authorized",
          "label" => "Authorized to work?",
          "field_type" => "yes_no",
          "required" => true,
          "section" => "Eligibility"
        }
      ]
    )

    open_posting = JobPosting.create!(
      branch: branch,
      application_form_template: template,
      slug: "promote-open-warehouse-role",
      title: "Warehouse Associate",
      department: "Operations",
      employment_type: "full_time",
      summary: "Evergreen role currently open in preview.",
      status: "open",
      is_sample: false
    )

    settings = SiteSetting.ensure_defaults!
    settings.update!(
      hero_headline: "500 cases in 1949. Evergreen Production Headline.",
      hero_then_media: placeholder_media,
      hero_now_media: licensed_open
    )

    # Excluded campaign tables
    Announcement.create!(
      title: "Preview Holiday Closure Notice",
      body: "Campaign announcement must not promote.",
      branch: branch,
      timezone: "Pacific/Guam",
      starts_at: 1.day.ago,
      ends_at: 5.days.from_now
    )
    CuratedEvent.create!(
      slug: "preview-only-campaign-event",
      title: "Preview Campaign Event",
      site_scope: "ambros",
      timezone: "Pacific/Guam",
      starts_at: 5.days.from_now,
      summary: "Campaign event must not promote.",
      branch: branch,
      age_gate_21: false
    )

    # Excluded staff & PII / transactional / operational tables
    staff = StaffUser.create!(
      clerk_user_id: "user_promote_staff_secret",
      email: "staff-secret-sentinel@example.test",
      full_name: "Staff Sentinel Person"
    )
    LegacyStaffRoles.assign!(staff, "super_admin")
    LegacyStaffRoles.assign!(staff, "rewards_ops", pickup_store: store)
    settings.update_columns(updated_by_staff_user_id: staff.id)

    application = JobApplication.create!(
      job_posting: open_posting,
      branch: branch,
      applicant_full_name: "Applicant Sentinel Person",
      applicant_email: "applicant-secret-sentinel@example.test",
      applicant_phone: "+1-671-999-0001",
      applicant_address: "999 Confidential Street",
      answers_json: [
        { "key" => "work_authorized", "label" => "Authorized to work?", "field_type" => "yes_no", "value" => true }
      ],
      consent_attested: true
    )
    JobApplicationDocument.create!(
      job_application: application,
      branch: branch,
      storage_key: "resumes/#{application.id}/secret-resume.pdf",
      original_filename: "applicant-sentinel-resume.pdf",
      content_type: "application/pdf",
      byte_size: 2048,
      sha256_checksum: "a" * 64,
      verified_magic_bytes_at: Time.current
    )
    PendingUpload.create!(
      job_posting: open_posting,
      consumed_by_job_application: application,
      token_digest: "b" * 64,
      incoming_object_key: "incoming/secret-upload.pdf",
      original_filename: "pending-sentinel.pdf",
      declared_content_type: "application/pdf",
      declared_byte_size: 2048,
      status: "consumed",
      expires_at: 10.minutes.from_now
    )
    Inquiry.create!(
      kind: "new_account",
      branch: branch,
      contact_name: "Inquiry Sentinel Person",
      contact_email: "inquiry-secret-sentinel@example.test",
      contact_phone: "+1-671-999-0002",
      organization_name: "Confidential Retail LLC",
      message: "Secret inquiry message sentinel."
    )
    AuditLog.record!(
      actor: staff,
      action: "test.sentinel",
      target_type: "JobApplication",
      target_id: application.id.to_s,
      metadata: { note: "audit_sentinel_marker" }
    )

    # 2. Export evergreen bundle to S3 storage
    bundle = described_class.export(s3_key: "promotions/test-evergreen.json")

    # Assert strictly allowlisted top-level data keys (0 campaign, 0 staff, 0 PII, 0 operational tables)
    expect(bundle["data"].keys).to match_array(described_class::EVERGREEN_TABLES)
    %w[
      announcements
      curated_events
      staff_users
      staff_role_assignments
      job_applications
      job_application_documents
      pending_uploads
      inquiries
      audit_logs
      platform_runtime_markers
    ].each do |excluded_table|
      expect(bundle["data"]).not_to have_key(excluded_table)
    end

    # Recursively scan entire serialized JSON for ANY PII/staff/campaign sentinel string
    serialized = JSON.generate(bundle)
    all_strings = collect_all_strings(bundle).join("\n")
    [
      "staff-secret-sentinel@example.test",
      "Staff Sentinel Person",
      "user_promote_staff_secret",
      "applicant-secret-sentinel@example.test",
      "Applicant Sentinel Person",
      "999 Confidential Street",
      "applicant-sentinel-resume.pdf",
      "pending-sentinel.pdf",
      "inquiry-secret-sentinel@example.test",
      "Inquiry Sentinel Person",
      "Confidential Retail LLC",
      "Secret inquiry message sentinel",
      "Preview Holiday Closure Notice",
      "Preview Campaign Event",
      "audit_sentinel_marker",
      "promote-sample-soda",
      "updated_by_staff_user_id"
    ].each do |forbidden_value|
      expect(serialized).not_to include(forbidden_value)
      expect(all_strings).not_to include(forbidden_value)
    end

    # Assert only serveable_in_production? media exported AND preview public_url is stripped
    exported_media_keys = bundle["data"]["media_assets"].map { |m| m["object_key"] }
    expect(exported_media_keys).to contain_exactly(licensed_open.object_key, ambros_official.object_key)
    expect(exported_media_keys).not_to include(placeholder_media.object_key, clearance_media.object_key)
    expect(bundle["data"]["media_assets"]).to all(satisfy { |m| !m.key?("public_url") })
    expect(serialized).not_to include("https://media.shimizu-technology.com")

    # Assert unpromoted media FKs were nulled out AND reported in flagged_unpromoted_media
    exported_branch = bundle["data"]["branches"].find { |b| b["slug"] == "guam-hq" }
    expect(exported_branch["crest_media_object_key"]).to eq(ambros_official.object_key)
    expect(exported_branch["hero_media_object_key"]).to be_nil

    exported_brand = bundle["data"]["brands"].find { |b| b["slug"] == evergreen_beer.slug }
    expect(exported_brand["logo_media_object_key"]).to be_nil

    exported_milestone = bundle["data"]["history_milestones"].find { |m| m["era_slug"] == milestone.era_slug }
    expect(exported_milestone["media_object_key"]).to be_nil

    exported_initiative = bundle["data"]["community_initiatives"].find { |i| i["slug"] == initiative.slug }
    expect(exported_initiative["media_object_key"]).to eq(licensed_open.object_key)

    expect(bundle["data"]["site_settings"]["hero_then_media_object_key"]).to be_nil
    expect(bundle["data"]["site_settings"]["hero_now_media_object_key"]).to eq(licensed_open.object_key)

    flagged = bundle["flagged_unpromoted_media"]
    expect(flagged).to include(
      a_hash_including("table" => "branches", "record_key" => "guam-hq", "field" => "hero_media_id", "media_object_key" => placeholder_media.object_key, "license_status" => "placeholder"),
      a_hash_including("table" => "brands", "record_key" => evergreen_beer.slug, "field" => "logo_media_asset_id", "media_object_key" => clearance_media.object_key, "needs_supplier_clearance" => true),
      a_hash_including("table" => "history_milestones", "record_key" => milestone.era_slug, "field" => "media_id", "media_object_key" => placeholder_media.object_key),
      a_hash_including("table" => "site_settings", "record_key" => "singleton", "field" => "hero_then_media_id", "media_object_key" => placeholder_media.object_key)
    )

    # Exported job postings are coerced to draft
    exported_posting = bundle["data"]["job_postings"].find { |p| p["slug"] == open_posting.slug }
    expect(exported_posting["status"]).to eq("draft")
    expect(exported_posting["published_at"]).to be_nil

    # 3. Clean target DB and import exported bundle (even tampering job_posting status to "open" must coerce to "draft")
    JobApplicationDocument.delete_all
    PendingUpload.delete_all
    JobApplication.delete_all
    Inquiry.delete_all
    Announcement.delete_all
    CuratedEvent.delete_all
    JobPosting.delete_all
    ApplicationFormTemplate.delete_all
    CommunityInitiative.delete_all
    HistoryMilestone.delete_all
    Brand.delete_all
    BrandCategory.delete_all
    ServiceMarket.delete_all
    StaffRoleAssignment.delete_all
    StaffUser.delete_all
    PickupStore.delete_all
    SiteSetting.delete_all
    ContactDesk.delete_all
    LeadershipProfile.delete_all
    Branch.delete_all
    MediaAsset.delete_all

    tampered = bundle.deep_dup
    tampered["data"]["job_postings"].each { |p| p["status"] = "open" }
    tampered["data"]["media_assets"].each do |m|
      m["public_url"] = "https://ambros-media-preview.s3.ap-southeast-1.amazonaws.com/#{m['object_key']}"
    end
    CmsBundleStorage.put_json(key: "promotions/test-evergreen.json", payload: tampered)

    import_result = described_class.import!(
      s3_key: "promotions/test-evergreen.json",
      env: { "PLATFORM_MODE" => "production" }
    )

    expect(import_result[:counts]["brands"]).to eq(1)
    expect(import_result[:counts]["job_postings"]).to eq(1)
    expect(import_result[:flagged_unpromoted_media_count]).to eq(4)

    # Every newly imported job posting MUST be draft
    expect(JobPosting.pluck(:status).uniq).to eq([ "draft" ])
    expect(JobPosting.find_by!(slug: open_posting.slug).published_at).to be_nil

    # Zero PII / staff / campaign rows imported
    expect(StaffUser.count).to eq(0)
    expect(JobApplication.count).to eq(0)
    expect(Inquiry.count).to eq(0)
    expect(Announcement.count).to eq(0)
    expect(CuratedEvent.count).to eq(0)

    # Unpromoted media absent; licensed media present with public_url stripped so MEDIA_CDN_BASE_URL resolves
    expect(MediaAsset.pluck(:object_key)).to contain_exactly(licensed_open.object_key, ambros_official.object_key)
    expect(MediaAsset.pluck(:public_url).uniq).to eq([ nil ])
    allow(ENV).to receive(:[]).and_call_original
    allow(ENV).to receive(:[]).with("MEDIA_CDN_BASE_URL").and_return("https://media.ambrosguam.com")
    expect(MediaAsset.find_by!(object_key: licensed_open.object_key).resolved_url).to eq(
      "https://media.ambrosguam.com/promote/open/licensed-hq.jpg"
    )
    expect(SiteSetting.current.hero_then_media_id).to be_nil
    expect(SiteSetting.current.hero_now_media.object_key).to eq(licensed_open.object_key)

    promo_audit = AuditLog.where(action: "cms.content_promoted").order(:id).last
    expect(promo_audit).to be_present
    expect(promo_audit.metadata_json["flagged_unpromoted_media_count"]).to eq(4)
  end

  it "imports newly promoted jobs as draft with published_at=nil, and preserves open status & published_at on re-promotion" do
    branch = Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Ambros Guam HQ"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end

    bundle = {
      "schema_version" => described_class::SCHEMA_VERSION,
      "data" => {
        "branches" => [
          {
            "slug" => branch.slug,
            "name" => branch.name,
            "territory_code" => branch.territory_code,
            "timezone" => branch.timezone,
            "active" => true
          }
        ],
        "job_postings" => [
          {
            "slug" => "promote-driver-role",
            "branch_slug" => branch.slug,
            "title" => "Delivery Driver",
            "department" => "Operations",
            "employment_type" => "full_time",
            "summary" => "Initial summary.",
            "status" => "open",
            "published_at" => Time.current.utc.iso8601,
            "is_sample" => false
          }
        ]
      }
    }

    # First promotion: new record is forced to draft with published_at: nil
    described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
    posting = JobPosting.find_by!(slug: "promote-driver-role")
    expect(posting.status).to eq("draft")
    expect(posting.published_at).to be_nil

    # HR opens the job in production
    live_published_at = 2.days.ago.change(usec: 0)
    posting.update!(status: "open", published_at: live_published_at)

    # Re-promotion updates evergreen copy while preserving live status & published_at
    updated_bundle = bundle.deep_dup
    updated_bundle["data"]["job_postings"][0]["summary"] = "Updated evergreen summary."
    updated_bundle["data"]["job_postings"][0]["status"] = "draft"
    updated_bundle["data"]["job_postings"][0]["published_at"] = nil

    described_class.import!(bundle_data: updated_bundle, env: { "PLATFORM_MODE" => "production" })
    posting.reload
    expect(posting.summary).to eq("Updated evergreen summary.")
    expect(posting.status).to eq("open")
    expect(posting.published_at).to eq(live_published_at)
  end

  it "exports only production-serveable, open-safe mosaic tiles and never silently promotes the rest" do
    mosaic_media = lambda do |key, **attrs|
      MediaAsset.create!({
        object_key: "promote/mosaic/#{key}.jpg",
        public_url: "https://media.shimizu-technology.com/promote/mosaic/#{key}.jpg",
        alt_text: "Synthetic #{key}",
        license_status: "licensed",
        usage_scope: "archival_corporate"
      }.merge(attrs))
    end

    target = mosaic_media.call("harmon", usage_scope: "open_corporate")
    licensed = mosaic_media.call("founder")
    unlicensed = mosaic_media.call("ribbon", license_status: "needs_rights")
    flagged = mosaic_media.call("family")
    SiteSetting.ensure_defaults!.update!(hero_mosaic_target_media: target)
    [ licensed, unlicensed, flagged ].each_with_index do |asset, idx|
      HeroMosaicTile.create!(media_asset: asset, sort_order: idx)
    end
    # The attachment guard refuses this edit now; write behind it to test the export filter.
    flagged.update_columns(shows_minors: true)

    bundle = described_class.export(s3_key: "promotions/test-mosaic.json", storage_adapter: memory_storage)
    settings = bundle["data"]["site_settings"]
    expect(settings["hero_mosaic_target_media_object_key"]).to eq(target.object_key)
    expect(settings["hero_mosaic_tiles"].map { |t| t["media_object_key"] }).to eq([ licensed.object_key ])
    flagged_keys = bundle["flagged_unpromoted_media"].map { |f| f["media_object_key"] }
    # Dropped tiles are recorded, never silently removed.
    expect(flagged_keys).to include(unlicensed.object_key, flagged.object_key)
    flagged_row = bundle["data"]["media_assets"].find { |m| m["object_key"] == flagged.object_key }
    expect(flagged_row["shows_minors"]).to be(true)
  end

  it "nulls and flags a hero target or slot photo flagged after it was attached, and the bundle still imports" do
    make = lambda do |key, **attrs|
      MediaAsset.create!({
        object_key: "promote/slots/#{key}.jpg",
        public_url: "https://media.shimizu-technology.com/promote/slots/#{key}.jpg",
        alt_text: "Synthetic #{key}",
        license_status: "licensed",
        usage_scope: "open_corporate"
      }.merge(attrs))
    end
    target = make.call("harmon")
    door = make.call("racks")
    team = make.call("team", license_status: "needs_rights")
    SiteSetting.ensure_defaults!.update!(hero_mosaic_target_media: target, brands_door_media: door, team_media: team)
    # The attachment guard refuses this edit now; write behind it to test the export filter.
    target.update_columns(shows_minors: true)

    bundle = described_class.export(s3_key: "promotions/test-slots.json", storage_adapter: memory_storage)
    settings = bundle["data"]["site_settings"]
    expect(settings["hero_mosaic_target_media_object_key"]).to be_nil
    expect(settings["brands_door_media_object_key"]).to eq(door.object_key)
    expect(settings["team_media_object_key"]).to be_nil
    flagged = bundle["flagged_unpromoted_media"].select { |f| f["table"] == "site_settings" }
    expect(flagged.map { |f| f["field"] }).to include("hero_mosaic_target_media_id", "team_media_id")
    expect(flagged.find { |f| f["field"] == "hero_mosaic_target_media_id" }["open_page_refusal_reasons"]).to include("cannot show minors")

    SiteSetting.current.update_columns(hero_mosaic_target_media_id: nil, brands_door_media_id: nil, team_media_id: nil)
    result = described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
    expect(result[:counts]["site_settings"]).to eq(1)
    expect(SiteSetting.current.hero_mosaic_target_media_id).to be_nil
    expect(SiteSetting.current.brands_door_media.object_key).to eq(door.object_key)
  end

  it "exports a branch crest only when it passes the production open-page rule, flagging the rest" do
    safe = MediaAsset.create!(
      object_key: "promote/crests/marpac.png",
      public_url: "https://media.shimizu-technology.com/promote/crests/marpac.png",
      alt_text: "Synthetic MarPac crest",
      license_status: "licensed",
      usage_scope: "open_corporate"
    )
    flagged = MediaAsset.create!(
      object_key: "promote/crests/palau.png",
      public_url: "https://media.shimizu-technology.com/promote/crests/palau.png",
      alt_text: "Synthetic Palau crest",
      license_status: "licensed",
      usage_scope: "open_corporate"
    )
    saipan = Branch.create!(slug: "promote-saipan", name: "Synthetic Saipan", territory_code: "MP",
                            timezone: "Pacific/Guam", crest_media: safe)
    palau = Branch.create!(slug: "promote-palau", name: "Synthetic Palau", territory_code: "PW",
                           timezone: "Pacific/Palau", crest_media: flagged)
    # The attachment guard refuses this edit now; write behind it to test the export filter.
    flagged.update_columns(shows_minors: true)

    bundle = described_class.export(s3_key: "promotions/test-crests.json", storage_adapter: memory_storage)
    rows = bundle["data"]["branches"].index_by { |b| b["slug"] }
    expect(rows[saipan.slug]["crest_media_object_key"]).to eq(safe.object_key)
    expect(rows[palau.slug]["crest_media_object_key"]).to be_nil
    entry = bundle["flagged_unpromoted_media"].find { |f| f["record_key"] == palau.slug }
    expect(entry).to include("table" => "branches", "field" => "crest_media_id", "media_object_key" => flagged.object_key)
    expect(entry["open_page_refusal_reasons"]).to include("cannot show minors")
  end

  describe "p1.14 tables and milestone photos" do
    let!(:branch) do
      Branch.create!(slug: "promote-desk-branch", name: "Synthetic Desk Branch", territory_code: "GU",
                     timezone: "Pacific/Guam")
    end

    def promote_media(key, **attrs)
      MediaAsset.create!({
        object_key: "promote/p114/#{key}.jpg",
        public_url: "https://media.shimizu-technology.com/promote/p114/#{key}.jpg",
        alt_text: "Synthetic #{key}",
        license_status: "licensed",
        usage_scope: "open_corporate"
      }.merge(attrs))
    end

    it "never exports contact desks or leadership profiles" do
      ContactDesk.create!(slug: "promote-desk", name: "Synthetic Desk", branch: branch, email: "desk@example.test")
      LeadershipProfile.create!(slug: "promote-leader", name: "Synthetic Leader", title: "Synthetic Title")

      bundle = described_class.export(s3_key: "promotions/test-p114.json", storage_adapter: memory_storage)
      expect(bundle["data"].keys).not_to include("contact_desks", "leadership_profiles")
      strings = collect_all_strings(bundle)
      expect(strings).not_to include("Synthetic Desk", "Synthetic Leader", "desk@example.test")
    end

    %w[contact_desks leadership_profiles].each do |table|
      it "refuses to import a bundle that carries #{table}" do
        bundle = {
          "schema_version" => described_class::SCHEMA_VERSION,
          "data" => { table => [ { "slug" => "injected", "name" => "Injected" } ] }
        }
        expect do
          described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
        end.to raise_error(described_class::InvalidBundleError, /non-evergreen table/)
      end
    end

    it "exports a milestone photo only when it is production open-safe, nulling and flagging the rest" do
      safe = promote_media("safe-stop")
      needs_rights = promote_media("rights-stop", license_status: "needs_rights")
      flagged_later = promote_media("minors-stop")
      ok_stop = HistoryMilestone.create!(year_label: "1974", era_slug: "promote-ok-stop", stop_location: "Hub",
                                         title: "Synthetic", body: "Synthetic.", photo_media: safe, facts: [ "Fact." ])
      rights_stop = HistoryMilestone.create!(year_label: "1990", era_slug: "promote-rights-stop", stop_location: "Hub",
                                             title: "Synthetic", body: "Synthetic.", photo_media: needs_rights)
      minors_stop = HistoryMilestone.create!(year_label: "2014", era_slug: "promote-minors-stop", stop_location: "Hub",
                                             title: "Synthetic", body: "Synthetic.", photo_media: flagged_later)
      # The attachment guard refuses this edit now; write behind it to test the export filter.
      flagged_later.update_columns(shows_minors: true)

      bundle = described_class.export(s3_key: "promotions/test-stops.json", storage_adapter: memory_storage)
      rows = bundle["data"]["history_milestones"].index_by { |m| m["era_slug"] }
      expect(rows[ok_stop.era_slug]).to include("photo_media_object_key" => safe.object_key, "facts" => [ "Fact." ])
      expect(rows[rights_stop.era_slug]["photo_media_object_key"]).to be_nil
      expect(rows[minors_stop.era_slug]["photo_media_object_key"]).to be_nil

      flagged = bundle["flagged_unpromoted_media"].select do |f|
        f["table"] == "history_milestones" && f["field"] == "photo_media_id"
      end
      expect(flagged.map { |f| f["record_key"] }).to contain_exactly(rights_stop.era_slug, minors_stop.era_slug)
      expect(flagged.find { |f| f["record_key"] == minors_stop.era_slug }["open_page_refusal_reasons"])
        .to include("cannot show minors")
    end
  end

  describe "brand and open-corporate media export (p1.17 media split)" do
    let!(:guam) do
      Branch.find_or_create_by!(slug: "guam-hq") do |b|
        b.name = "Ambros Guam HQ"
        b.territory_code = "GU"
        b.timezone = "Pacific/Guam"
      end
    end
    let!(:beer_cat) do
      BrandCategory.find_or_create_by!(slug: "beer") do |c|
        c.name = "Beer & Malt Beverages"
        c.regulated_category = true
        c.sort_order = 10
      end
    end

    def split_media(key, **attrs)
      MediaAsset.create!({
        object_key: "promote/p117/#{key}.jpg",
        public_url: "https://media.shimizu-technology.com/promote/p117/#{key}.jpg",
        alt_text: "Synthetic #{key}",
        license_status: "licensed",
        usage_scope: "open_corporate"
      }.merge(attrs))
    end

    # `target_state` turns this database into the production target before the import: it still has
    # the photos attached, as an earlier promotion left them, and clean (issue #52).
    def export_and_import(key, target_state: nil)
      bundle = described_class.export(s3_key: "promotions/#{key}.json", storage_adapter: memory_storage)
      target_state&.call
      result = described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
      [ bundle, result ]
    end

    it "promotes a licensed gated_alcohol beer logo and hero cleanly" do
      shot = split_media("lager-shot", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)
      lager = Brand.create!(brand_category: beer_cat, slug: "promote-split-lager", name: "Synthetic Split Lager",
                            logo_media_asset: shot, hero_media_asset: shot)

      bundle, result = export_and_import("test-split-ok")
      row = bundle["data"]["brands"].find { |b| b["slug"] == lager.slug }
      expect(row).to include("logo_media_object_key" => shot.object_key, "hero_media_object_key" => shot.object_key)
      expect(bundle["flagged_unpromoted_media"].select { |f| f["record_key"] == lager.slug }).to be_empty
      expect(result[:counts]["brands"]).to be >= 1
      expect(lager.reload.logo_media_asset.object_key).to eq(shot.object_key)
    end

    # Preview flagged the photos, so the export leaves them off the brand; production still has them
    # attached and clean, and the import flags them and takes them off in one go.
    it "nulls and flags an unsafe brand asset with its brand-page reasons, and the bundle still imports" do
      shot = split_media("minors-shot", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)
      archival = split_media("flagged-archival", usage_scope: "archival_corporate")
      lager = Brand.create!(brand_category: beer_cat, slug: "promote-unsafe-lager", name: "Synthetic Unsafe Lager",
                            logo_media_asset: shot, hero_media_asset: archival)
      # Forced past the update guard, as a stale or hand-edited row would be.
      shot.update_columns(shows_minors: true)
      archival.update_columns(depicts_alcohol_or_tobacco: true)

      bundle, result = export_and_import(
        "test-split-unsafe",
        target_state: lambda {
          shot.update_columns(shows_minors: false)
          archival.update_columns(depicts_alcohol_or_tobacco: false)
        }
      )
      row = bundle["data"]["brands"].find { |b| b["slug"] == lager.slug }
      expect(row["logo_media_object_key"]).to be_nil
      expect(row["hero_media_object_key"]).to be_nil
      flagged = bundle["flagged_unpromoted_media"].select { |f| f["record_key"] == lager.slug }.index_by { |f| f["field"] }
      expect(flagged["logo_media_asset_id"]["brand_page_refusal_reasons"]).to include("cannot show minors")
      expect(flagged["hero_media_asset_id"]["brand_page_refusal_reasons"].join).to include("gated_alcohol")
      expect(result[:counts]["brands"]).to be >= 1
      expect(lager.reload.logo_media_asset_id).to be_nil
      expect(lager.hero_media_asset_id).to be_nil
      expect(shot.reload.shows_minors).to be(true)
      expect(archival.reload.depicts_alcohol_or_tobacco).to be(true)
    end

    it "rolls the whole import back when a record outside the bundle would keep the flagged photo" do
      shot = split_media("outside-shot", usage_scope: "gated_alcohol", depicts_alcohol_or_tobacco: true)
      lager = Brand.create!(brand_category: beer_cat, slug: "promote-outside-lager", name: "Synthetic Outside Lager",
                            logo_media_asset: shot)
      shot.update_columns(shows_minors: true)
      bundle = described_class.export(s3_key: "promotions/test-split-outside.json", storage_adapter: memory_storage)

      shot.update_columns(shows_minors: false)
      # Only in production: the bundle doesn't carry it, so the import can't move it.
      stout = Brand.create!(brand_category: beer_cat, slug: "promote-outside-stout", name: "Synthetic Outside Stout",
                            logo_media_asset: shot)

      expect do
        described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
      end.to raise_error(ActiveRecord::RecordInvalid, /Synthetic Outside Stout/)
      expect(shot.reload.shows_minors).to be(false)
      expect(lager.reload.logo_media_asset_id).to eq(shot.id)
      expect(stout.reload.logo_media_asset_id).to eq(shot.id)
    end

    it "applies each open-corporate slot's own rule on export (branch hero, milestone, community, then/now)" do
      # Archival scope: the database refuses alcohol flags on open_corporate rows outright.
      hero = split_media("branch-hero", usage_scope: "archival_corporate")
      stop_photo = split_media("stop-media", usage_scope: "archival_corporate")
      community = split_media("community-media", usage_scope: "archival_corporate")
      then_photo = split_media("then-photo", usage_scope: "archival_corporate")
      guam.update!(hero_media: hero)
      stop = HistoryMilestone.create!(year_label: "1949", era_slug: "promote-split-stop", stop_location: "Hub",
                                      title: "Synthetic", body: "Synthetic.", media: stop_photo)
      initiative = CommunityInitiative.create!(slug: "promote-split-initiative", title: "Synthetic",
                                               metric_highlight: "1", body: "Synthetic.", media: community)
      SiteSetting.ensure_defaults!.update!(hero_then_media: then_photo)
      photos = [ hero, stop_photo, community, then_photo ]
      photos.each { |asset| asset.update_columns(depicts_alcohol_or_tobacco: true) }

      # Production still has each photo attached, and clean.
      bundle, result = export_and_import(
        "test-split-open",
        target_state: -> { photos.each { |asset| asset.update_columns(depicts_alcohol_or_tobacco: false) } }
      )
      data = bundle["data"]
      expect(data["branches"].find { |b| b["slug"] == guam.slug }["hero_media_object_key"]).to be_nil
      expect(data["history_milestones"].find { |m| m["era_slug"] == stop.era_slug }["media_object_key"]).to be_nil
      expect(data["community_initiatives"].find { |i| i["slug"] == initiative.slug }["media_object_key"]).to be_nil
      expect(data["site_settings"]["hero_then_media_object_key"]).to be_nil
      reasons = bundle["flagged_unpromoted_media"].filter_map { |f| f["open_corporate_refusal_reasons"] }
      expect(reasons.size).to be >= 4
      expect(reasons).to all(include("cannot depict alcohol or tobacco"))
      expect(result[:counts]["site_settings"]).to eq(1)
      expect(guam.reload.hero_media_id).to be_nil
      expect(stop.reload.media_id).to be_nil
      expect(initiative.reload.media_id).to be_nil
      expect(SiteSetting.current.hero_then_media_id).to be_nil
      expect(photos.map { |asset| asset.reload.depicts_alcohol_or_tobacco }).to all(be(true))
    end
  end

  it "carries uploaded photos' sizes, focus point and kind, and leaves unfinished uploads behind" do
    variants = { "thumb" => "media/2026/spec-promo-thumb.webp", "medium" => "media/2026/spec-promo-medium.webp",
                 "large" => "media/2026/spec-promo-large.webp" }
    uploaded = MediaAsset.create!(object_key: variants["large"], alt_text: "Synthetic uploaded photo", license_status: "licensed",
                                  usage_scope: "open_corporate", variants: variants, focal_point: "35% 60%")
    MediaAsset.create!(object_key: "processing/spec-unfinished", alt_text: "Synthetic unfinished", license_status: "licensed",
                       usage_scope: "open_corporate", status: "processing")

    bundle = described_class.export(s3_key: "promotions/test-m1.json", storage_adapter: memory_storage)
    row = bundle["data"]["media_assets"].find { |m| m["object_key"] == uploaded.object_key }
    expect(row).to include("kind" => "image", "variants" => variants, "focal_point" => "35% 60%")
    expect(bundle["data"]["media_assets"].map { |m| m["object_key"] }).not_to include("processing/spec-unfinished")

    uploaded.update_columns(variants: {}, focal_point: nil)
    described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
    expect(uploaded.reload).to have_attributes(variants: variants, focal_point: "35% 60%", kind: "image")
  end

  # Slice M-Rights: when and how the supplier approved it; who recorded it stays in preview.
  it "carries a recorded supplier approval's date and note, never who recorded it" do
    approved_at = Time.zone.parse("2026-12-12 02:00:00")
    staff = staff_with_roles!("owner")
    approved = MediaAsset.create!(object_key: "media/2026/spec-promo-approved-large.webp", alt_text: "Synthetic approved crate",
                                  license_status: "licensed", usage_scope: "open_corporate", supplier_approved_at: approved_at,
                                  supplier_approved_by_staff_user: staff, supplier_approval_note: "Synthetic supplier email")

    bundle = described_class.export(s3_key: "promotions/test-mrights.json", storage_adapter: memory_storage)
    row = bundle["data"]["media_assets"].find { |m| m["object_key"] == approved.object_key }
    expect(row).to include("supplier_approved_at" => approved_at.iso8601, "supplier_approval_note" => "Synthetic supplier email")
    expect(row.keys.grep(/staff/)).to eq([])

    approved.update_columns(supplier_approved_at: nil, supplier_approval_note: nil)
    described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
    expect(approved.reload).to have_attributes(supplier_approved_at: approved_at, supplier_approval_note: "Synthetic supplier email")
  end

  it "refuses importing a bundle that injects non-evergreen tables" do
    bad_bundle = {
      "schema_version" => described_class::SCHEMA_VERSION,
      "data" => {
        "inquiries" => [ { "contact_email" => "leak@example.test" } ]
      }
    }

    expect do
      described_class.import!(bundle_data: bad_bundle)
    end.to raise_error(described_class::InvalidBundleError, /non-evergreen table/)
  end

  # p2.06: the 7 pickup stores are evergreen content and promote; the shop catalog (a campaign
  # table) and every redemption and ledger row never do.
  describe "pickup_stores (p2.06)" do
    it "keeps pickup_stores on the allowlist and reward_items, reward_redemptions and the ledger off it" do
      expect(described_class::EVERGREEN_TABLES).to include("pickup_stores")
      expect(described_class::EVERGREEN_TABLES).not_to include("reward_items", "reward_redemptions", "reward_ledger_entries",
                                                               "reward_qr_batches", "reward_qr_codes", "consumer_accounts")
    end

    it "exports every store with its pickup fields and none of the shop's items or redemptions, and imports them back" do
      store = shop_store!(slug: "promote-pickup-store", weekdays: [ 2, 4, 6 ])
      slots = [ { "start" => "10:00", "end" => "12:00" }, { "start" => "14:15", "end" => "18:00" } ]
      store.update!(hours_text: "Pickups 10 AM – 6 PM", pickup_slots: slots, sort_order: 30)
      member = create_active_member!(demo_phone(71))
      member.update!(email: "promote-member@example.test")
      grant_points!(member, 100)
      item = shop_item!(slug: "promote-shop-hat", title: "Promote Shop Hat", points: 30)
      redemption = RewardRedemptionCreator.call(account: member, item_ref: item.slug, pickup_store_ref: store.slug,
                                                pickup_date: next_pickup_date(store).iso8601, pickup_window: "am").redemption

      bundle = described_class.export(s3_key: "promotions/test-pickup-stores.json", storage_adapter: memory_storage)
      expect(bundle["data"].keys).to include("pickup_stores")
      expect(bundle["data"].keys).not_to include("reward_items", "reward_redemptions", "reward_ledger_entries")
      row = bundle["data"]["pickup_stores"].find { |s| s["slug"] == "promote-pickup-store" }
      expect(row).to include("name" => store.name, "village" => "Tamuning", "address" => "Synthetic address",
                             "hours_text" => "Pickups 10 AM – 6 PM", "pickup_weekdays" => [ 2, 4, 6 ],
                             "sort_order" => 30, "active" => true)
      expect(row["pickup_slots"]).to eq(slots)
      strings = collect_all_strings(bundle)
      expect(strings).not_to include("Promote Shop Hat", redemption.confirmation_code, "promote-member@example.test",
                                     member.public_reference)

      store.update_columns(hours_text: nil, pickup_weekdays: [ 1 ], pickup_slots: slots.first(1), address: nil)
      described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
      expect(store.reload).to have_attributes(pickup_slots: slots, hours_text: "Pickups 10 AM – 6 PM", pickup_weekdays: [ 2, 4, 6 ],
                                              address: "Synthetic address")
    end

    it "lets a bundle row clear a store's sample flag, and keeps the flag when the key is absent" do
      sample = shop_store!(slug: "promote-replaced-sample")
      sample.update_columns(is_sample: true)
      bundle = { "schema_version" => described_class::SCHEMA_VERSION,
                 "data" => { "pickup_stores" => [ { "slug" => sample.slug, "name" => "Real Store", "village" => "Yigo",
                                                    "is_sample" => false } ] } }
      described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
      expect(sample.reload).to have_attributes(is_sample: false, name: "Real Store")

      other = shop_store!(slug: "promote-kept-sample")
      other.update_columns(is_sample: true)
      bundle["data"]["pickup_stores"] = [ { "slug" => other.slug, "name" => "Still Sample", "village" => "Yigo" } ]
      described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
      expect(other.reload.is_sample).to be(true)
    end

    it "never exports a synthetic sample store" do
      sample = shop_store!(slug: "promote-sample-store")
      sample.update_columns(is_sample: true)
      bundle = described_class.export(s3_key: "promotions/test-sample-stores.json", storage_adapter: memory_storage)
      expect(bundle["data"]["pickup_stores"].map { |s| s["slug"] }).not_to include("promote-sample-store")
    end

    %w[reward_items reward_redemptions].each do |table|
      it "refuses to import a bundle that carries #{table}" do
        bundle = { "schema_version" => described_class::SCHEMA_VERSION,
                   "data" => { table => [ { "slug" => "injected" } ] } }
        expect do
          described_class.import!(bundle_data: bundle, env: { "PLATFORM_MODE" => "production" })
        end.to raise_error(described_class::InvalidBundleError, /non-evergreen table/)
      end
    end
  end
end
