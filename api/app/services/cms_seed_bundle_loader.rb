require "json"

class CmsSeedBundleLoader
  class Error < StandardError; end
  class InvalidBundleError < Error; end
  class ProductionSafetyError < Error; end

  DEFAULT_S3_KEY = "seed-bundles/ambros-poc-v1.json".freeze

  SUPPORTED_TABLES = %w[
    media_assets
    site_settings
    branches
    service_markets
    pickup_stores
    history_milestones
    leadership_profiles
    contact_desks
    community_initiatives
    curated_events
    brand_categories
    brands
    application_form_templates
    job_postings
    announcements
  ].freeze

  MEDIA_REFERENCE_KEYS = %w[
    media_object_key
    hero_then_media_object_key
    hero_now_media_object_key
    hero_mosaic_target_media_object_key
    brands_door_media_object_key
    team_media_object_key
    crest_media_object_key
    hero_media_object_key
    logo_media_object_key
    photo_media_object_key
    founder_media_object_key
    founder_family_media_object_key
  ].freeze

  # Fields an older bundle (made before slices W2/W3) doesn't carry. Loading one still works, but
  # these stay as they are or empty, so the loader says the bundle needs a fresh export.
  REEXPORT_WARNING = "This seed bundle was exported before the homepage and History editors (W2/W3): " \
                     "%s. Re-export it (MODE=export rails cms:promote_content) so they travel too.".freeze
  # Same for a bundle made before Current Guam's legal pages moved into site_settings (slice L1):
  # the target keeps its own Current Guam Terms, Privacy and Official Rules.
  LEGAL_REEXPORT_WARNING = "This seed bundle was exported before Current Guam's Terms, Privacy and Official Rules " \
                           "were editable (L1), so the ones here were kept. Re-export it " \
                           "(MODE=export rails cms:promote_content) so they travel too.".freeze
  CURRENT_LEGAL_FIELDS = %w[current_terms_markdown current_privacy_markdown current_official_rules_markdown].freeze

  def self.load!(
    bundle_data: nil,
    bundle_path: nil,
    s3_key: nil,
    storage_adapter: nil,
    env: ENV,
    record_audit_log: true,
    preserve_existing_job_status: false
  )
    new(
      bundle_data: bundle_data,
      bundle_path: bundle_path,
      s3_key: s3_key,
      storage_adapter: storage_adapter,
      env: env,
      record_audit_log: record_audit_log,
      preserve_existing_job_status: preserve_existing_job_status
    ).load!
  end

  def initialize(
    bundle_data: nil,
    bundle_path: nil,
    s3_key: nil,
    storage_adapter: nil,
    env: ENV,
    record_audit_log: true,
    preserve_existing_job_status: false
  )
    @bundle_data = bundle_data
    @bundle_path = bundle_path
    @s3_key = s3_key
    @storage_adapter = storage_adapter
    @env = env
    @record_audit_log = record_audit_log
    @preserve_existing_job_status = preserve_existing_job_status
  end

  def load!
    payload, source_label = resolve_bundle_payload!
    data = extract_data_section!(payload)

    enforce_production_safety!(data) if production_environment?

    counts = {}
    warnings = reexport_warnings(data)
    warnings.each { |warning| Rails.logger.warn("[CmsSeedBundleLoader] #{warning}") }

    ActiveRecord::Base.transaction do
      media_by_key = upsert_media_assets!(Array(data["media_assets"]), counts)
      branches_by_slug = upsert_branches!(Array(data["branches"]), media_by_key, counts)
      markets_by_slug = upsert_service_markets!(Array(data["service_markets"]), branches_by_slug, counts)
      upsert_pickup_stores!(Array(data["pickup_stores"]), counts)
      categories_by_slug = upsert_brand_categories!(Array(data["brand_categories"]), counts)
      upsert_brands!(Array(data["brands"]), categories_by_slug, markets_by_slug, media_by_key, counts)
      upsert_history_milestones!(Array(data["history_milestones"]), media_by_key, counts)
      upsert_leadership_profiles!(Array(data["leadership_profiles"]), media_by_key, counts)
      upsert_contact_desks!(Array(data["contact_desks"]), branches_by_slug, counts)
      upsert_community_initiatives!(Array(data["community_initiatives"]), media_by_key, counts)
      upsert_curated_events!(Array(data["curated_events"]), branches_by_slug, media_by_key, counts)
      # A question can move from a job to its form in one bundle: take it off the job first, so the
      # form doesn't clash with a question the job is about to drop.
      drop_removed_job_questions!(Array(data["job_postings"]))
      templates_by_slug = upsert_application_form_templates!(
        Array(data["application_form_templates"]),
        branches_by_slug,
        counts
      )
      upsert_job_postings!(Array(data["job_postings"]), branches_by_slug, templates_by_slug, counts)
      upsert_announcements!(Array(data["announcements"]), branches_by_slug, counts)
      upsert_site_settings!(data["site_settings"], media_by_key, counts)
      # Issue #52: the photos' attachment guard, now that the bundle's records point where they should.
      check_deferred_media_slots!

      if @record_audit_log
        AuditLog.record!(
          actor: nil,
          actor_role: "system",
          action: "cms.seed_bundle_loaded",
          target_type: "CmsSeedBundle",
          target_id: source_label,
          metadata: {
            source: source_label,
            counts: counts
          }
        )
      end
    end

    {
      source: source_label,
      counts: counts,
      warnings: warnings
    }
  end

  private

  # Plain warnings for an older bundle: stops without a map place, or homepage settings without
  # the founder photo keys.
  def reexport_warnings(data)
    missing = []
    milestones = Array(data["history_milestones"]).select { |row| row.is_a?(Hash) }
    without_place = milestones.count { |row| !row.key?("map_stop") }
    missing << "#{without_place} history #{without_place == 1 ? 'stop has' : 'stops have'} no map place" if without_place.positive?

    settings = data["site_settings"]
    if settings.is_a?(Hash) && SiteSetting::FOUNDER_MEDIA_SLOTS.keys.none? { |slot| settings.key?("#{slot}_object_key") }
      missing << "the homepage settings have no founder photos"
    end
    warnings = missing.empty? ? [] : [ format(REEXPORT_WARNING, missing.join(" and ")) ]
    # A full export carries the Ambros legal texts; one with those but none of Current Guam's predates L1.
    if settings.is_a?(Hash) && settings.key?("terms_markdown") && CURRENT_LEGAL_FIELDS.none? { |field| settings.key?(field) }
      warnings << LEGAL_REEXPORT_WARNING
    end
    warnings
  end

  def production_environment?
    PlatformMode.current(env: @env) == "production" ||
      PlatformRuntimeMarker.current_environment.to_s == "production"
  end

  def resolve_bundle_payload!
    if !@bundle_data.nil?
      parsed = @bundle_data.is_a?(String) ? JSON.parse(@bundle_data) : @bundle_data
      return [ deep_stringify(parsed), "inline" ]
    end

    explicit_path = @bundle_path.to_s.strip.presence || @env["CMS_SEED_BUNDLE_PATH"].to_s.strip.presence
    if explicit_path
      raise InvalidBundleError, "Seed bundle file not found at '#{explicit_path}'." unless File.file?(explicit_path)

      parsed = JSON.parse(File.read(explicit_path))
      return [ deep_stringify(parsed), "file:#{File.basename(explicit_path)}" ]
    end

    object_path = @s3_key.to_s.strip.presence
    object_path ||= @env.fetch("CMS_SEED_BUNDLE_KEY", DEFAULT_S3_KEY).to_s.strip
    raise InvalidBundleError, "Seed bundle S3 key cannot be blank." if object_path.empty?

    parsed = CmsBundleStorage.get_json(key: object_path, storage_adapter: @storage_adapter)
    [ deep_stringify(parsed), "s3:#{object_path}" ]
  rescue JSON::ParserError => e
    raise InvalidBundleError, "Seed bundle contains invalid JSON: #{e.message}"
  end

  def extract_data_section!(payload)
    unless payload.is_a?(Hash)
      raise InvalidBundleError, "Seed bundle root must be a JSON object."
    end

    section = payload["data"].is_a?(Hash) ? payload["data"] : payload
    unknown_keys = section.keys - SUPPORTED_TABLES - %w[schema_version exported_at generated_at metadata]
    if unknown_keys.any?
      raise InvalidBundleError, "Seed bundle contains unsupported table key(s): #{unknown_keys.sort.join(', ')}."
    end

    section
  end

  def enforce_production_safety!(data)
    bundle_media = {}

    Array(data["media_assets"]).each do |entry|
      next unless entry.is_a?(Hash)

      object_key = entry["object_key"].to_s.strip
      existing_media = MediaAsset.find_by(object_key: object_key)
      license_status = entry["license_status"].to_s.strip.presence || existing_media&.license_status.to_s
      needs_clearance =
        if entry.key?("needs_supplier_clearance")
          ActiveModel::Type::Boolean.new.cast(entry["needs_supplier_clearance"]) == true
        else
          existing_media ? existing_media.needs_supplier_clearance? : false
        end
      bundle_media[object_key] = {
        license_status: license_status,
        needs_supplier_clearance: needs_clearance
      }

      if MediaAsset::UNSERVEABLE_PRODUCTION_LICENSE_STATUSES.include?(license_status) || needs_clearance
        raise ProductionSafetyError,
              "Production safety guard refused unserveable media_asset '#{object_key}' " \
              "(license_status=#{license_status}, needs_supplier_clearance=#{needs_clearance})."
      end
    end

    if data["site_settings"].is_a?(Hash)
      Array(data["site_settings"]["hero_mosaic_tiles"]).each do |tile|
        ref_key = tile.is_a?(Hash) ? tile["media_object_key"].to_s.strip : ""
        next if ref_key.empty?

        bundle_entry = bundle_media[ref_key]
        unserveable =
          if bundle_entry
            MediaAsset::UNSERVEABLE_PRODUCTION_LICENSE_STATUSES.include?(bundle_entry[:license_status]) ||
              bundle_entry[:needs_supplier_clearance]
          else
            existing = MediaAsset.find_by(object_key: ref_key)
            existing.present? && !existing.serveable_in_production?
          end
        if unserveable
          raise ProductionSafetyError,
                "Production safety guard refused site_settings.hero_mosaic_tiles referencing unserveable media '#{ref_key}'."
        end
      end
    end

    SUPPORTED_TABLES.each do |table|
      raw_rows = data[table]
      rows = raw_rows.is_a?(Hash) ? [ raw_rows ] : Array(raw_rows)

      rows.each_with_index do |row, idx|
        next unless row.is_a?(Hash)

        if ActiveModel::Type::Boolean.new.cast(row["is_sample"]) == true
          label = row["slug"] || row["era_slug"] || row["title"] || "##{idx + 1}"
          raise ProductionSafetyError,
                "Production safety guard refused sample record '#{label}' in #{table} (is_sample=true)."
        end

        if ActiveModel::Type::Boolean.new.cast(row["is_demo_placeholder"]) == true
          label = row["slug"] || "##{idx + 1}"
          raise ProductionSafetyError,
                "Production safety guard refused demo placeholder record '#{label}' in #{table}."
        end

        MEDIA_REFERENCE_KEYS.each do |media_key_field|
          ref_key = row[media_key_field].to_s.strip
          next if ref_key.empty?

          bundle_entry = bundle_media[ref_key]
          if bundle_entry
            if MediaAsset::UNSERVEABLE_PRODUCTION_LICENSE_STATUSES.include?(bundle_entry[:license_status]) ||
               bundle_entry[:needs_supplier_clearance]
              raise ProductionSafetyError,
                    "Production safety guard refused #{table}.#{media_key_field} referencing unserveable media '#{ref_key}'."
            end
          else
            existing = MediaAsset.find_by(object_key: ref_key)
            if existing && !existing.serveable_in_production?
              raise ProductionSafetyError,
                    "Production safety guard refused #{table}.#{media_key_field} referencing unserveable media '#{ref_key}'."
            end
          end
        end
      end
    end
  end

  # Photos are saved before the records that use them, so the attachment guard waits for the end of
  # the import (check_deferred_media_slots!): a bundle may flag a photo and take it off a record, or
  # make it safe and put it on one, in the same promotion.
  def upsert_media_assets!(rows, counts)
    media_by_key = {}
    @deferred_slot_checks = {}
    counts["media_assets"] = 0

    rows.each do |attrs|
      object_key = attrs.fetch("object_key").to_s.strip
      record = MediaAsset.find_or_initialize_by(object_key: object_key)
      depicts_default = record.persisted? ? record.depicts_alcohol_or_tobacco? : false
      clearance_default = record.persisted? ? record.needs_supplier_clearance? : false
      minors_default = record.persisted? ? record.shows_minors? : false
      record.assign_attributes(
        public_url: attrs.key?("public_url") ? attrs["public_url"] : record.public_url,
        alt_text: attrs.key?("alt_text") ? attrs["alt_text"] : record.alt_text,
        license_status: attrs["license_status"] || record.license_status || "placeholder",
        usage_scope: attrs["usage_scope"] || record.usage_scope || "open_corporate",
        depicts_alcohol_or_tobacco: boolean_attr(attrs, "depicts_alcohol_or_tobacco", default: depicts_default),
        needs_supplier_clearance: boolean_attr(attrs, "needs_supplier_clearance", default: clearance_default),
        shows_minors: boolean_attr(attrs, "shows_minors", default: minors_default)
      )
      # Upload fields (slice M1), carried by CmsContentPromoter. Older bundles leave them as they are.
      record.kind = attrs["kind"] if attrs.key?("kind")
      record.variants = attrs["variants"].is_a?(Hash) ? attrs["variants"].slice(*MediaAsset::VARIANT_NAMES) : {} if attrs.key?("variants")
      record.focal_point = attrs["focal_point"] if attrs.key?("focal_point")
      # Slice M-Rights: a recorded supplier approval (when and how), carried by CmsContentPromoter.
      record.supplier_approved_at = attrs["supplier_approved_at"] if attrs.key?("supplier_approved_at")
      record.supplier_approval_note = attrs["supplier_approval_note"] if attrs.key?("supplier_approval_note")
      record.defer_attached_slot_guard = true
      AmbrosReviewFacts.correct(record)
      AmbrosReviewData.correct(record)
      originals = record.persisted? ? record.changed_attributes.to_h : {}
      record.save!
      # A photo listed twice keeps its values from before the first save.
      earlier = @deferred_slot_checks[record.id]&.last || {}
      @deferred_slot_checks[record.id] = [ record, originals.merge(earlier) ]
      media_by_key[record.object_key] = record
      counts["media_assets"] += 1
    end

    media_by_key
  end

  # Rolls the whole import back when a record still using a photo (one the bundle didn't move, or
  # one outside the bundle) would be left with a photo it can't use there.
  def check_deferred_media_slots!
    @deferred_slot_checks.each_value do |record, originals|
      record.defer_attached_slot_guard = false
      record.check_attached_slots!(originals)
    end
  end

  def upsert_branches!(rows, media_by_key, counts)
    branches_by_slug = {}
    counts["branches"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      record = Branch.find_or_initialize_by(slug: slug)
      record.assign_attributes(
        name: attrs["name"],
        territory_code: attrs["territory_code"],
        timezone: attrs["timezone"],
        # The address and phone show on the homepage and footer (slice W2): an older bundle with
        # no value never blanks one staff already filled in.
        address: attrs["address"].presence || record.address,
        map_url: attrs["map_url"],
        phone: attrs["phone"].presence || record.phone,
        contact_email: attrs["contact_email"],
        hours_json: attrs.key?("hours_json") ? attrs["hours_json"] : (record.hours_json || {}),
        external_consumer_url: attrs["external_consumer_url"],
        external_consumer_label: attrs["external_consumer_label"],
        crest_media: resolve_media(attrs["crest_media_object_key"], media_by_key),
        hero_media: resolve_media(attrs["hero_media_object_key"], media_by_key),
        description: attrs["description"],
        sort_order: attrs.key?("sort_order") ? attrs["sort_order"].to_i : (record.sort_order || 0),
        active: boolean_attr(attrs, "active", default: true)
      )
      AmbrosReviewContent.correct(record)
      record.save!
      branches_by_slug[record.slug] = record
      counts["branches"] += 1
    end

    branches_by_slug
  end

  # An old bundle can refer to a market by its previous slug, even in a brands-only import.
  def find_service_market(slug)
    market = ServiceMarket.find_by(slug: slug)
    market ||= ServiceMarket.find_by(slug: AmbrosReviewFacts::MAJURO) if slug == AmbrosReviewFacts::LEGACY_MAJURO
    market
  end

  def upsert_service_markets!(rows, branches_by_slug, counts)
    markets_by_slug = {}
    counts["service_markets"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      serving_branch = resolve_branch!(attrs["serving_branch_slug"], branches_by_slug, required: true)
      record = find_service_market(slug) || ServiceMarket.new(slug: slug)
      record.assign_attributes(
        name: attrs["name"],
        region_group: attrs["region_group"],
        serving_branch: serving_branch,
        description: attrs["description"],
        sort_order: attrs.key?("sort_order") ? attrs["sort_order"].to_i : (record.sort_order || 0),
        active: boolean_attr(attrs, "active", default: true)
      )
      AmbrosReviewFacts.correct(record)
      record.save!
      markets_by_slug[slug] = record
      markets_by_slug[record.slug] = record
      counts["service_markets"] += 1
    end

    markets_by_slug
  end

  def upsert_pickup_stores!(rows, counts)
    counts["pickup_stores"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      record = PickupStore.find_or_initialize_by(slug: slug)
      record.assign_attributes(
        name: attrs["name"],
        village: attrs["village"],
        active: boolean_attr(attrs, "active", default: true)
      )
      record.address = attrs["address"] if attrs.key?("address")
      record.hours_text = attrs["hours_text"] if attrs.key?("hours_text")
      record.pickup_slots = attrs["pickup_slots"] if attrs.key?("pickup_slots")
      record.pickup_weekdays = Array(attrs["pickup_weekdays"]) if attrs.key?("pickup_weekdays")
      record.sort_order = attrs["sort_order"].to_i if attrs.key?("sort_order")
      # Present in the bundle: the bundle decides (a real store can replace a sample one).
      # Absent: the existing flag stays.
      record.is_sample = boolean_attr(attrs, "is_sample", default: record.is_sample) if attrs.key?("is_sample")
      record.save!
      counts["pickup_stores"] += 1
    end
  end

  def upsert_brand_categories!(rows, counts)
    categories_by_slug = {}
    counts["brand_categories"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      record = BrandCategory.find_or_initialize_by(slug: slug)
      regulated_default = BrandCategory::REGULATED_SLUGS.include?(slug)
      record.assign_attributes(
        name: attrs["name"],
        description: attrs["description"],
        regulated_category: boolean_attr(attrs, "regulated_category", default: regulated_default),
        sort_order: attrs.key?("sort_order") ? attrs["sort_order"].to_i : (record.sort_order || 0),
        active: boolean_attr(attrs, "active", default: true)
      )
      record.save!
      categories_by_slug[record.slug] = record
      counts["brand_categories"] += 1
    end

    categories_by_slug
  end

  def upsert_brands!(rows, categories_by_slug, markets_by_slug, media_by_key, counts)
    counts["brands"] = 0
    redirect = AmbrosReviewFacts.majuro_redirect unless rows.empty?

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      category_slug = attrs.fetch("brand_category_slug").to_s.strip.downcase
      category = categories_by_slug[category_slug] || BrandCategory.find_by!(slug: category_slug)

      service_market_ids =
        if attrs.key?("service_market_slugs")
          Array(attrs["service_market_slugs"]).map do |market_slug|
            normalized = market_slug.to_s.strip.downcase
            market = markets_by_slug[normalized] || find_service_market(normalized)
            raise ActiveRecord::RecordNotFound, "Missing service market" unless market
            market.id
          end
        else
          Array(attrs["service_market_ids"]).map(&:to_i)
        end

      record = Brand.find_or_initialize_by(slug: slug)
      age_gate_default = record.persisted? ? record.age_gate_21? : true
      tobacco_default = record.persisted? ? record.is_tobacco_corporate_only? : category.tobacco?
      record.assign_attributes(
        brand_category: category,
        name: attrs["name"],
        supplier_name: attrs["supplier_name"],
        brand_family_id: attrs["brand_family_id"],
        summary: attrs["summary"],
        tasting_notes: attrs["tasting_notes"],
        age_gate_21: boolean_attr(attrs, "age_gate_21", default: age_gate_default),
        is_tobacco_corporate_only: boolean_attr(attrs, "is_tobacco_corporate_only", default: tobacco_default),
        logo_media_asset: resolve_media(attrs["logo_media_object_key"], media_by_key),
        hero_media_asset: resolve_media(attrs["hero_media_object_key"], media_by_key),
        new_until: attrs["new_until"],
        territory_slugs: Array(attrs["territory_slugs"]),
        service_market_ids: service_market_ids,
        external_url: attrs["external_url"],
        featured: boolean_attr(attrs, "featured", default: false),
        sort_order: attrs.key?("sort_order") ? attrs["sort_order"].to_i : (record.sort_order || 0),
        active: boolean_attr(attrs, "active", default: true),
        is_sample: boolean_attr(attrs, "is_sample", default: false)
      )
      AmbrosReviewContent.correct(record)
      AmbrosReviewFacts.correct(record, market_redirect: redirect)
      AmbrosReviewData.correct(record)
      AmbrosReviewR3Facts.correct(record)
      record.save!
      counts["brands"] += 1
    end
  end

  # An existing stop is patched with only the keys its row carries, so an additive patch (for
  # example p1.14's milestone photos and facts) never clears copy or archival media it omits.
  # A new stop takes every field (missing required copy fails validation as before).
  def upsert_history_milestones!(rows, media_by_key, counts)
    counts["history_milestones"] = 0

    rows.each do |attrs|
      era_slug = attrs.fetch("era_slug").to_s.strip.downcase
      record = HistoryMilestone.find_or_initialize_by(era_slug: era_slug)
      full = record.new_record?
      assignable = {}
      %w[year_label stop_location title body].each do |field|
        assignable[field] = attrs[field] if full || attrs.key?(field)
      end
      if full || attrs.key?("media_object_key")
        assignable["media"] = resolve_media(attrs["media_object_key"], media_by_key)
      end
      if attrs.key?("photo_media_object_key")
        assignable["photo_media"] = resolve_media(attrs["photo_media_object_key"], media_by_key)
      end
      assignable["facts"] = Array(attrs["facts"]) if attrs.key?("facts")
      %w[map_stop big_number big_number_caption].each do |field|
        assignable[field] = attrs[field] if attrs.key?(field)
      end
      if full || attrs.key?("sort_order")
        assignable["sort_order"] = attrs.key?("sort_order") ? attrs["sort_order"].to_i : (record.sort_order || 0)
      end
      assignable["active"] = boolean_attr(attrs, "active", default: true) if full || attrs.key?("active")
      record.assign_attributes(assignable)
      AmbrosReviewContent.correct(record)
      AmbrosReviewR4Fixes.correct(record)
      record.save!
      counts["history_milestones"] += 1
    end
  end

  def upsert_leadership_profiles!(rows, media_by_key, counts)
    counts["leadership_profiles"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      record = LeadershipProfile.find_or_initialize_by(slug: slug)
      record.assign_attributes(
        name: attrs["name"],
        title: attrs["title"],
        generation_label: attrs["generation_label"],
        photo_media: resolve_media(attrs["photo_media_object_key"], media_by_key),
        position: attrs.key?("position") ? attrs["position"].to_i : (record.position || 0),
        active: boolean_attr(attrs, "active", default: true)
      )
      AmbrosReviewR3Facts.correct(record)
      record.save!
      counts["leadership_profiles"] += 1
    end
  end

  def upsert_contact_desks!(rows, branches_by_slug, counts)
    counts["contact_desks"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      branch = resolve_branch!(attrs["branch_slug"], branches_by_slug, required: true)
      record = ContactDesk.find_or_initialize_by(slug: slug)
      record.assign_attributes(
        name: attrs["name"],
        branch: branch,
        brand_category_slugs: Array(attrs["brand_category_slugs"]),
        description: attrs["description"],
        hours_text: attrs["hours_text"],
        phone: attrs["phone"],
        whatsapp_e164: attrs["whatsapp_e164"],
        email: attrs["email"],
        uses_main_line: boolean_attr(attrs, "uses_main_line", default: false),
        display_contact_name: attrs["display_contact_name"],
        position: attrs.key?("position") ? attrs["position"].to_i : (record.position || 0),
        active: boolean_attr(attrs, "active", default: true),
        is_demo_placeholder: boolean_attr(attrs, "is_demo_placeholder", default: false)
      )
      AmbrosReviewContent.correct(record)
      record.save!
      counts["contact_desks"] += 1
    end
  end

  def upsert_community_initiatives!(rows, media_by_key, counts)
    counts["community_initiatives"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      record = CommunityInitiative.find_or_initialize_by(slug: slug)
      record.assign_attributes(
        title: attrs["title"],
        metric_highlight: attrs["metric_highlight"],
        body: attrs["body"],
        media: resolve_media(attrs["media_object_key"], media_by_key),
        sort_order: attrs.key?("sort_order") ? attrs["sort_order"].to_i : (record.sort_order || 0),
        active: boolean_attr(attrs, "active", default: true)
      )
      AmbrosReviewContent.correct(record)
      AmbrosReviewFacts.correct(record)
      AmbrosReviewData.correct(record)
      AmbrosReviewR3Facts.correct(record)
      record.save!
      counts["community_initiatives"] += 1
    end
  end

  def upsert_curated_events!(rows, branches_by_slug, media_by_key, counts)
    counts["curated_events"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      branch = resolve_branch!(attrs["branch_slug"], branches_by_slug, required: false)
      record = CuratedEvent.find_or_initialize_by(slug: slug)
      record.assign_attributes(
        title: attrs["title"],
        site_scope: attrs["site_scope"] || "ambros",
        timezone: attrs["timezone"] || "Pacific/Guam",
        starts_at: attrs["starts_at"],
        ends_at: attrs["ends_at"],
        venue: attrs["venue"],
        summary: attrs["summary"],
        rules_pdf_url: attrs["rules_pdf_url"],
        partner_link_url: attrs["partner_link_url"],
        source_kind: attrs["source_kind"] || "curated",
        age_gate_21: boolean_attr(attrs, "age_gate_21", default: false),
        branch: branch,
        media: resolve_media(attrs["media_object_key"], media_by_key),
        is_sample: boolean_attr(attrs, "is_sample", default: false),
        active: boolean_attr(attrs, "active", default: true)
      )
      record.save!
      counts["curated_events"] += 1
    end
  end

  def upsert_application_form_templates!(rows, branches_by_slug, counts)
    templates_by_slug = {}
    counts["application_form_templates"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      branch = resolve_branch!(attrs["branch_slug"], branches_by_slug, required: false)
      record = ApplicationFormTemplate.find_or_initialize_by(slug: slug)
      record.assign_attributes(
        name: attrs["name"],
        branch: branch,
        description: attrs["description"],
        fields_json: attrs.key?("fields_json") ? attrs["fields_json"] : [],
        active: boolean_attr(attrs, "active", default: true)
      )
      # Templates load exactly as the bundle has them. ambros:review_r1_content relabels the
      # eligibility question; run it again after reloading an older bundle.
      record.save!
      templates_by_slug[record.slug] = record
      counts["application_form_templates"] += 1
    end

    templates_by_slug
  end

  # For each job already stored, removes the questions its bundle row no longer has (by key). The
  # full job is saved, and validated, by upsert_job_postings! later in the same transaction.
  def drop_removed_job_questions!(rows)
    rows.each do |attrs|
      record = JobPosting.find_by(slug: attrs.fetch("slug").to_s.strip.downcase)
      next if record.nil?

      kept_keys = CareersFieldValidator.keys_of(attrs["custom_fields_json"])
      stored = Array(record.custom_fields_json)
      kept = stored.select { |field| field.is_a?(Hash) && kept_keys.include?(field["key"].to_s) }
      record.update_columns(custom_fields_json: kept) if kept.size != stored.size
    end
  end

  def upsert_job_postings!(rows, branches_by_slug, templates_by_slug, counts)
    counts["job_postings"] = 0

    rows.each do |attrs|
      slug = attrs.fetch("slug").to_s.strip.downcase
      branch = resolve_branch!(attrs["branch_slug"], branches_by_slug, required: true)
      template_slug = attrs["application_form_template_slug"].to_s.strip.downcase.presence
      template = template_slug ? (templates_by_slug[template_slug] || ApplicationFormTemplate.find_by!(slug: template_slug)) : nil

      record = JobPosting.find_or_initialize_by(slug: slug)
      status_value =
        if @preserve_existing_job_status && record.persisted?
          record.status
        elsif @preserve_existing_job_status
          "draft"
        else
          attrs["status"] || "draft"
        end
      published_at_value =
        if @preserve_existing_job_status && record.persisted?
          record.published_at
        elsif @preserve_existing_job_status
          nil
        else
          attrs["published_at"]
        end

      record.assign_attributes(
        branch: branch,
        application_form_template: template,
        title: attrs["title"],
        department: attrs["department"],
        employment_type: attrs["employment_type"] || "full_time",
        location_label: attrs["location_label"],
        summary: attrs["summary"],
        responsibilities: attrs["responsibilities"],
        qualifications: attrs["qualifications"],
        compensation_note: attrs["compensation_note"],
        custom_fields_json: attrs.key?("custom_fields_json") ? attrs["custom_fields_json"] : [],
        printable_pdf_url: attrs["printable_pdf_url"],
        status: status_value,
        published_at: published_at_value,
        closes_at: attrs["closes_at"],
        sort_order: attrs.key?("sort_order") ? attrs["sort_order"].to_i : (record.sort_order || 0),
        is_sample: boolean_attr(attrs, "is_sample", default: false)
      )
      AmbrosReviewContent.correct(record)
      AmbrosReviewFacts.correct(record)
      AmbrosReviewR4Fixes.correct(record)
      record.save!
      counts["job_postings"] += 1
    end
  end

  def upsert_announcements!(rows, branches_by_slug, counts)
    counts["announcements"] = 0

    rows.each do |attrs|
      branch = resolve_branch!(attrs["branch_slug"], branches_by_slug, required: false)
      title = attrs.fetch("title").to_s.strip
      record = Announcement.find_or_initialize_by(title: title, branch_id: branch&.id)
      record.assign_attributes(
        body: attrs["body"],
        cta_label: attrs["cta_label"],
        cta_url: attrs["cta_url"],
        timezone: attrs["timezone"] || "Pacific/Guam",
        starts_at: attrs["starts_at"],
        ends_at: attrs["ends_at"],
        active: boolean_attr(attrs, "active", default: true)
      )
      record.save!
      counts["announcements"] += 1
    end
  end

  def upsert_site_settings!(attrs, media_by_key, counts)
    counts["site_settings"] = 0
    return if attrs.nil?

    raise InvalidBundleError, "site_settings must be a JSON object." unless attrs.is_a?(Hash)

    record = SiteSetting.ensure_defaults!
    # Same row lock as the admin save, so an import can't interleave with a staff edit (and the
    # applicant notice version bump reads the row it writes).
    record.lock!
    assignable = {}

    %w[
      age_gate_copy_version
      hero_eyebrow
      hero_headline
      hero_subheadline
      hero_then_label
      hero_now_label
      responsible_drinking_notice
      current_guam_bridge_copy
      terms_markdown
      privacy_markdown
      applicant_privacy_notice
      eeo_statement
      accommodation_contact
      current_support_email
      current_support_phone
      current_support_label
      footer_greeting
      hero_mosaic_caption
      team_media_caption
      then_now_heading
      then_now_lede
      then_caption_title
      then_caption_text
      now_caption_title
      now_caption_text
      company_cards
    ].concat(CURRENT_LEGAL_FIELDS).each do |field|
      assignable[field] = attrs[field] if attrs.key?(field)
    end

    if attrs.key?("hero_then_media_object_key")
      assignable["hero_then_media"] = resolve_media(attrs["hero_then_media_object_key"], media_by_key)
    end
    if attrs.key?("hero_now_media_object_key")
      assignable["hero_now_media"] = resolve_media(attrs["hero_now_media_object_key"], media_by_key)
    end
    [ *SiteSetting::OPEN_PAGE_MEDIA_SLOTS.keys, *SiteSetting::FOUNDER_MEDIA_SLOTS.keys ].each do |slot|
      key = "#{slot}_object_key"
      assignable[slot.to_s] = resolve_media(attrs[key], media_by_key) if attrs.key?(key)
    end

    record.assign_attributes(assignable)
    AmbrosReviewContent.correct(record)
    AmbrosReviewR3Facts.correct(record)
    AmbrosReviewR4Fixes.correct(record)
    record.save!
    counts["site_settings"] = 1

    upsert_hero_mosaic_tiles!(attrs["hero_mosaic_tiles"], media_by_key, counts) if attrs.key?("hero_mosaic_tiles")
  end

  # Replaces the ordered mosaic list. Each tile is saved through HeroMosaicTile validation,
  # which enforces the open-safe mosaic invariant, so an unsafe photo aborts the whole load.
  def upsert_hero_mosaic_tiles!(rows, media_by_key, counts)
    raise InvalidBundleError, "site_settings.hero_mosaic_tiles must be a JSON array." unless rows.nil? || rows.is_a?(Array)

    rows = Array(rows)
    # Same ceiling as the admin API, checked before anything is deleted, so a seed load can
    # never create a mosaic the admin editor would then refuse to save.
    if rows.size > HeroMosaicTile::MAX_TILES
      raise InvalidBundleError,
            "site_settings.hero_mosaic_tiles cannot exceed #{HeroMosaicTile::MAX_TILES} photos (got #{rows.size})."
    end
    unless rows.all? { |row| row.is_a?(Hash) }
      raise InvalidBundleError, "Each hero_mosaic_tiles entry must be a JSON object."
    end

    resolved = rows.map do |row|
      { media_asset: resolve_media(row.fetch("media_object_key"), media_by_key), focal_point: row["focal_point"] }
    end
    HeroMosaicTile.replace_all!(resolved)
    counts["hero_mosaic_tiles"] = resolved.size
  end

  def resolve_media(object_key, media_by_key)
    key = object_key.to_s.strip
    return nil if key.empty?

    media_by_key[key] || MediaAsset.find_by!(object_key: key)
  end

  def resolve_branch!(slug, branches_by_slug, required:)
    normalized = slug.to_s.strip.downcase
    if normalized.empty?
      raise InvalidBundleError, "Missing required branch_slug reference." if required

      return nil
    end

    branches_by_slug[normalized] || Branch.find_by!(slug: normalized)
  end

  def boolean_attr(attrs, key, default:)
    return default unless attrs.key?(key)

    ActiveModel::Type::Boolean.new.cast(attrs[key]) == true
  end

  def deep_stringify(value)
    case value
    when Hash
      value.each_with_object({}) { |(k, v), acc| acc[k.to_s] = deep_stringify(v) }
    when Array
      value.map { |item| deep_stringify(item) }
    else
      value
    end
  end
end
