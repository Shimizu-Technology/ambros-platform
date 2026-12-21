require "json"

class CmsContentPromoter
  class Error < StandardError; end
  class InvalidBundleError < Error; end
  class ProductionSafetyError < Error; end

  SCHEMA_VERSION = "2026-12-evergreen-v1".freeze
  DEFAULT_S3_KEY = "promotions/ambros-evergreen-latest.json".freeze

  # Strict allowlist of evergreen CMS tables eligible for preview -> production promotion.
  # Campaign tables (announcements, curated_events, promotions, promotion_brands, reward_items) and
  # ALL PII/staff/transactional/operational tables (consumer_accounts, reward_redemptions,
  # reward_ledger_entries, reward_qr_batches, reward_qr_codes and the ones below)
  # (staff_users, staff_roles, staff_role_permissions, staff_role_assignments, job_applications,
  # job_application_documents, pending_uploads, media_uploads,
  # inquiries, audit_logs, platform_runtime_markers) are strictly excluded. contact_desks (POC demo
  # numbers) and leadership_profiles (every name and photo needs Ambros's okay first) are also left
  # out: production gets them from Ambros directly, through admin.
  EVERGREEN_TABLES = %w[
    media_assets
    branches
    service_markets
    pickup_stores
    brand_categories
    brands
    history_milestones
    community_initiatives
    application_form_templates
    job_postings
    site_settings
  ].freeze

  def self.export(output_path: nil, s3_key: nil, storage_adapter: nil, include_samples: false)
    new(storage_adapter: storage_adapter).export(
      output_path: output_path,
      s3_key: s3_key,
      include_samples: include_samples
    )
  end

  def self.import!(bundle_data: nil, bundle_path: nil, s3_key: nil, storage_adapter: nil, env: ENV)
    new(storage_adapter: storage_adapter, env: env).import!(
      bundle_data: bundle_data,
      bundle_path: bundle_path,
      s3_key: s3_key
    )
  end

  def initialize(storage_adapter: nil, env: ENV)
    @storage_adapter = storage_adapter
    @env = env
  end

  def export(output_path: nil, s3_key: nil, include_samples: false)
    flagged_unpromoted_media = []

    all_media = MediaAsset.order(:object_key, :id).to_a
    # Only finished photos travel: one still processing, refused or archived has nothing to serve.
    promoted_media = all_media.select { |asset| asset.ready? && asset.serveable_in_production? }
    promoted_media_by_id = promoted_media.index_by(&:id)

    branches_by_id = Branch.includes(:crest_media, :hero_media).order(:sort_order, :id).index_by(&:id)
    markets_by_id = ServiceMarket.order(:sort_order, :id).index_by(&:id)
    categories_by_id = BrandCategory.order(:sort_order, :id).index_by(&:id)
    templates_by_id = ApplicationFormTemplate.order(:id).index_by(&:id)

    # Every media slot exports through the same rule its model validates on import, so a
    # bundle can never carry a photo the import would refuse (which would abort the whole
    # promotion with RecordInvalid). A refused or unpromoted photo is exported as null and
    # recorded in flagged_unpromoted_media with the reasons, never silently promoted.
    flag_media = lambda do |asset, table:, record_key:, field:, reasons: {}|
      flagged_unpromoted_media << {
        "table" => table,
        "record_key" => record_key,
        "field" => field,
        "media_object_key" => asset.object_key,
        "license_status" => asset.license_status,
        "needs_supplier_clearance" => asset.needs_supplier_clearance?
      }.merge(reasons)
      nil
    end

    # Homepage-owned slots (crests, mosaic, door/team photos, milestone photos).
    resolve_open_page_media_key = lambda do |asset, record_key:, field:, table: "site_settings"|
      return nil if asset.nil?
      return asset.object_key if asset.open_page_safe?(mode: "production") && promoted_media_by_id.key?(asset.id)

      flag_media.call(asset, table: table, record_key: record_key, field: field,
                             reasons: { "open_page_refusal_reasons" => asset.open_page_refusal_reasons })
    end

    # Other open-corporate slots (branch heroes, milestone media, community, then/now).
    resolve_open_corporate_media_key = lambda do |asset, table:, record_key:, field:|
      return nil if asset.nil?
      return asset.object_key if asset.open_corporate_hero_eligible? && promoted_media_by_id.key?(asset.id)

      flag_media.call(asset, table: table, record_key: record_key, field: field,
                             reasons: { "open_corporate_refusal_reasons" => asset.open_corporate_refusal_reasons })
    end

    # Brand logo / hero: the brand-page rule (spec v8 §4.0 media split).
    resolve_brand_page_media_key = lambda do |asset, brand:, field:|
      return nil if asset.nil?
      return asset.object_key if asset.brand_page_safe?(brand, mode: "production") && promoted_media_by_id.key?(asset.id)

      flag_media.call(asset, table: "brands", record_key: brand.slug, field: field,
                             reasons: { "brand_page_refusal_reasons" => asset.brand_page_refusal_reasons(brand) })
    end

    data = {}

    data["media_assets"] = promoted_media.map do |asset|
      # Omit preview public_url so production always resolves promoted media
      # through its own MEDIA_CDN_BASE_URL + object_key (never hotlinking preview S3).
      {
        "object_key" => asset.object_key,
        "alt_text" => asset.alt_text,
        "license_status" => asset.license_status,
        "usage_scope" => asset.usage_scope,
        "depicts_alcohol_or_tobacco" => asset.depicts_alcohol_or_tobacco?,
        "needs_supplier_clearance" => asset.needs_supplier_clearance?,
        "shows_minors" => asset.shows_minors?,
        # Upload fields (slice M1): the WebP sizes' keys, the crop focus and the kind, so promoted
        # photos keep their sizes. Production serves these keys from its own MEDIA_CDN_BASE_URL.
        "kind" => asset.kind,
        "variants" => asset.variants.presence || {},
        "focal_point" => asset.focal_point,
        # "Supplier photo, approved" (slice M-Rights): when and how. Who recorded it stays behind,
        # because staff accounts differ between preview and production.
        "supplier_approved_at" => asset.supplier_approved_at&.iso8601,
        "supplier_approval_note" => asset.supplier_approval_note
      }
    end

    data["branches"] = branches_by_id.values.map do |branch|
      {
        "slug" => branch.slug,
        "name" => branch.name,
        "territory_code" => branch.territory_code,
        "timezone" => branch.timezone,
        "address" => branch.address,
        "map_url" => branch.map_url,
        "phone" => branch.phone,
        "contact_email" => branch.contact_email,
        "hours_json" => branch.hours_json,
        "external_consumer_url" => branch.external_consumer_url,
        "external_consumer_label" => branch.external_consumer_label,
        # Crests are homepage-owned: same production open-page rule as the site_settings slots.
        "crest_media_object_key" => resolve_open_page_media_key.call(
          branch.crest_media,
          record_key: branch.slug,
          field: "crest_media_id",
          table: "branches"
        ),
        "hero_media_object_key" => resolve_open_corporate_media_key.call(
          branch.hero_media,
          table: "branches",
          record_key: branch.slug,
          field: "hero_media_id"
        ),
        "description" => branch.description,
        "sort_order" => branch.sort_order,
        "active" => branch.active?
      }
    end

    data["service_markets"] = markets_by_id.values.map do |market|
      {
        "slug" => market.slug,
        "name" => market.name,
        "region_group" => market.region_group,
        "serving_branch_slug" => branches_by_id.fetch(market.serving_branch_id).slug,
        "description" => market.description,
        "sort_order" => market.sort_order,
        "active" => market.active?
      }
    end

    # Synthetic sample stores never reach production (they'd be bookable there).
    store_scope = PickupStore.order(:slug, :id)
    store_scope = store_scope.where(is_sample: false) unless include_samples
    data["pickup_stores"] = store_scope.map do |store|
      {
        "slug" => store.slug,
        "name" => store.name,
        "village" => store.village,
        "address" => store.address,
        "hours_text" => store.hours_text,
        "pickup_slots" => store.pickup_slots,
        "pickup_weekdays" => store.pickup_weekdays,
        "sort_order" => store.sort_order,
        "is_sample" => store.is_sample?,
        "active" => store.active?
      }
    end

    data["brand_categories"] = categories_by_id.values.map do |category|
      {
        "slug" => category.slug,
        "name" => category.name,
        "description" => category.description,
        "regulated_category" => category.regulated_category?,
        "sort_order" => category.sort_order,
        "active" => category.active?
      }
    end

    brand_scope = Brand.includes(:brand_category, :logo_media_asset, :hero_media_asset).order(:sort_order, :slug, :id)
    brand_scope = brand_scope.where(is_sample: false) unless include_samples

    data["brands"] = brand_scope.map do |brand|
      market_slugs = Array(brand.service_market_ids).filter_map { |mid| markets_by_id[mid]&.slug }
      {
        "slug" => brand.slug,
        "brand_category_slug" => categories_by_id.fetch(brand.brand_category_id).slug,
        "name" => brand.name,
        "supplier_name" => brand.supplier_name,
        "brand_family_id" => brand.brand_family_id,
        "summary" => brand.summary,
        "tasting_notes" => brand.tasting_notes,
        "age_gate_21" => brand.age_gate_21?,
        "is_tobacco_corporate_only" => brand.is_tobacco_corporate_only?,
        "logo_media_object_key" => resolve_brand_page_media_key.call(
          brand.logo_media_asset, brand: brand, field: "logo_media_asset_id"
        ),
        "hero_media_object_key" => resolve_brand_page_media_key.call(
          brand.hero_media_asset, brand: brand, field: "hero_media_asset_id"
        ),
        "new_until" => brand.new_until&.iso8601,
        "territory_slugs" => Array(brand.territory_slugs),
        "service_market_slugs" => market_slugs,
        "external_url" => brand.external_url,
        "featured" => brand.featured?,
        "sort_order" => brand.sort_order,
        "active" => brand.active?,
        "is_sample" => false
      }
    end

    data["history_milestones"] = HistoryMilestone.includes(:media, :photo_media).order(:sort_order, :id).map do |milestone|
      {
        "era_slug" => milestone.era_slug,
        "year_label" => milestone.year_label,
        "stop_location" => milestone.stop_location,
        "title" => milestone.title,
        "body" => milestone.body,
        "media_object_key" => resolve_open_corporate_media_key.call(
          milestone.media,
          table: "history_milestones",
          record_key: milestone.era_slug,
          field: "media_id"
        ),
        # The small milestone photo follows the production open-page rule, like the crests.
        "photo_media_object_key" => resolve_open_page_media_key.call(
          milestone.photo_media,
          table: "history_milestones",
          record_key: milestone.era_slug,
          field: "photo_media_id"
        ),
        "facts" => milestone.facts,
        "map_stop" => milestone.map_stop,
        "big_number" => milestone.big_number,
        "big_number_caption" => milestone.big_number_caption,
        "sort_order" => milestone.sort_order,
        "active" => milestone.active?
      }
    end

    data["community_initiatives"] = CommunityInitiative.includes(:media).order(:sort_order, :id).map do |initiative|
      {
        "slug" => initiative.slug,
        "title" => initiative.title,
        "metric_highlight" => initiative.metric_highlight,
        "body" => initiative.body,
        "media_object_key" => resolve_open_corporate_media_key.call(
          initiative.media,
          table: "community_initiatives",
          record_key: initiative.slug,
          field: "media_id"
        ),
        "sort_order" => initiative.sort_order,
        "active" => initiative.active?
      }
    end

    data["application_form_templates"] = templates_by_id.values.map do |template|
      {
        "slug" => template.slug,
        "name" => template.name,
        "branch_slug" => template.branch_id ? branches_by_id[template.branch_id]&.slug : nil,
        "description" => template.description,
        "fields_json" => template.fields_json,
        "active" => template.active?
      }
    end

    posting_scope = JobPosting.order(:sort_order, :slug, :id)
    posting_scope = posting_scope.where(is_sample: false) unless include_samples

    data["job_postings"] = posting_scope.map do |posting|
      {
        "slug" => posting.slug,
        "branch_slug" => branches_by_id.fetch(posting.branch_id).slug,
        "application_form_template_slug" => posting.application_form_template_id ? templates_by_id[posting.application_form_template_id]&.slug : nil,
        "title" => posting.title,
        "department" => posting.department,
        "employment_type" => posting.employment_type,
        "location_label" => posting.location_label,
        "summary" => posting.summary,
        "responsibilities" => posting.responsibilities,
        "qualifications" => posting.qualifications,
        "compensation_note" => posting.compensation_note,
        "custom_fields_json" => posting.custom_fields_json,
        "printable_pdf_url" => posting.printable_pdf_url,
        # Every promoted job posting is coerced to draft so operators explicitly review & open for launch.
        "status" => "draft",
        "published_at" => nil,
        "closes_at" => posting.closes_at&.utc&.iso8601,
        "sort_order" => posting.sort_order,
        "is_sample" => false
      }
    end

    site_setting = SiteSetting.first
    data["site_settings"] =
      if site_setting
        {
          "age_gate_copy_version" => site_setting.age_gate_copy_version,
          "hero_eyebrow" => site_setting.hero_eyebrow,
          "hero_headline" => site_setting.hero_headline,
          "hero_subheadline" => site_setting.hero_subheadline,
          "hero_then_label" => site_setting.hero_then_label,
          "hero_now_label" => site_setting.hero_now_label,
          "hero_then_media_object_key" => resolve_open_corporate_media_key.call(
            site_setting.hero_then_media,
            table: "site_settings",
            record_key: "singleton",
            field: "hero_then_media_id"
          ),
          "hero_now_media_object_key" => resolve_open_corporate_media_key.call(
            site_setting.hero_now_media,
            table: "site_settings",
            record_key: "singleton",
            field: "hero_now_media_id"
          ),
          "responsible_drinking_notice" => site_setting.responsible_drinking_notice,
          "current_guam_bridge_copy" => site_setting.current_guam_bridge_copy,
          "terms_markdown" => site_setting.terms_markdown,
          "privacy_markdown" => site_setting.privacy_markdown,
          "applicant_privacy_notice" => site_setting.applicant_privacy_notice,
          "eeo_statement" => site_setting.eeo_statement,
          "accommodation_contact" => site_setting.accommodation_contact,
          # Current Guam's legal pages (L1). Their "Last updated" dates and the applicant notice
          # version don't travel: the target stamps them when the words change there.
          "current_terms_markdown" => site_setting.current_terms_markdown,
          "current_privacy_markdown" => site_setting.current_privacy_markdown,
          "current_official_rules_markdown" => site_setting.current_official_rules_markdown,
          # Current Guam's member support contact.
          "current_support_email" => site_setting.current_support_email,
          "current_support_phone" => site_setting.current_support_phone,
          "current_support_label" => site_setting.current_support_label,
          "footer_greeting" => site_setting.footer_greeting,
          "hero_mosaic_caption" => site_setting.hero_mosaic_caption,
          "team_media_caption" => site_setting.team_media_caption,
          **SiteSetting::THEN_NOW_COPY_LIMITS.keys.to_h { |field| [ field.to_s, site_setting.public_send(field) ] },
          "company_cards" => site_setting.ordered_company_cards,
          # The founder story photos follow the open-corporate rule, like the history stops.
          **SiteSetting::FOUNDER_MEDIA_SLOTS.keys.to_h do |slot|
            [
              "#{slot}_object_key",
              resolve_open_corporate_media_key.call(
                site_setting.public_send(slot),
                table: "site_settings",
                record_key: "singleton",
                field: "#{slot}_id"
              )
            ]
          end,
          # Homepage-owned open-page slots and mosaic tiles: only photos that pass the
          # production open-page rule travel; anything else is exported as null / dropped and
          # recorded in flagged_unpromoted_media, never silently promoted.
          **SiteSetting::OPEN_PAGE_MEDIA_SLOTS.keys.to_h do |slot|
            [
              "#{slot}_object_key",
              resolve_open_page_media_key.call(
                site_setting.public_send(slot),
                record_key: "singleton",
                field: "#{slot}_id"
              )
            ]
          end,
          "hero_mosaic_tiles" => HeroMosaicTile.ordered.includes(:media_asset).filter_map do |tile|
            key = resolve_open_page_media_key.call(
              tile.media_asset,
              record_key: "hero_mosaic_tiles",
              field: "media_asset_id"
            )
            next if key.nil?

            { "media_object_key" => key, "focal_point" => tile.focal_point }
          end
        }
      end

    payload = {
      "schema_version" => SCHEMA_VERSION,
      "exported_at" => Time.current.utc.iso8601,
      "evergreen_tables" => EVERGREEN_TABLES,
      "data" => data,
      "flagged_unpromoted_media" => flagged_unpromoted_media
    }

    if output_path.present?
      File.write(output_path, JSON.pretty_generate(payload))
    end

    if s3_key.present?
      CmsBundleStorage.put_json(key: s3_key, payload: payload, storage_adapter: @storage_adapter)
    end

    payload
  end

  def import!(bundle_data: nil, bundle_path: nil, s3_key: nil)
    payload, source_label = resolve_import_payload!(
      bundle_data: bundle_data,
      bundle_path: bundle_path,
      s3_key: s3_key
    )
    data = payload["data"]
    raise InvalidBundleError, "Promotion bundle must contain a 'data' object." unless data.is_a?(Hash)

    disallowed_tables = data.keys - EVERGREEN_TABLES
    if disallowed_tables.any?
      raise InvalidBundleError,
            "Promotion bundle contains non-evergreen table(s): #{disallowed_tables.sort.join(', ')}."
    end

    # Strictly enforce production-cleared media (with preview public_url stripped)
    # and draft-only default for newly promoted job postings on import.
    sanitized_data = deep_stringify(data)
    sanitized_data["media_assets"] = Array(sanitized_data["media_assets"]).map do |asset|
      next asset unless asset.is_a?(Hash)

      status = asset["license_status"].to_s.strip
      needs_clearance = ActiveModel::Type::Boolean.new.cast(asset["needs_supplier_clearance"]) == true
      if MediaAsset::UNSERVEABLE_PRODUCTION_LICENSE_STATUSES.include?(status) || needs_clearance
        raise ProductionSafetyError,
              "Cannot promote unserveable media asset '#{asset['object_key']}' " \
              "(license_status=#{status}, needs_supplier_clearance=#{needs_clearance})."
      end

      # Always clear public_url on promoted media so production resolves via MEDIA_CDN_BASE_URL.
      asset.except("public_url").merge("public_url" => nil)
    end

    %w[brands job_postings].each do |table|
      Array(sanitized_data[table]).each do |row|
        next unless row.is_a?(Hash)

        if ActiveModel::Type::Boolean.new.cast(row["is_sample"]) == true
          raise ProductionSafetyError, "Cannot promote sample row '#{row['slug']}' from #{table}."
        end
      end
    end

    # Newly promoted job_postings always import as draft with published_at=nil;
    # existing postings in target DB preserve their live status and published_at.
    sanitized_data["job_postings"] = Array(sanitized_data["job_postings"]).map do |posting|
      posting.merge("status" => "draft", "published_at" => nil, "is_sample" => false)
    end

    flagged_count = Array(payload["flagged_unpromoted_media"]).size

    # Use CmsSeedBundleLoader's transactional upsert logic restricted strictly to EVERGREEN_TABLES,
    # then record a dedicated cms.content_promoted audit log entry.
    result = nil
    ActiveRecord::Base.transaction do
      result = CmsSeedBundleLoader.load!(
        bundle_data: { "data" => sanitized_data },
        env: @env,
        record_audit_log: false,
        preserve_existing_job_status: true
      )

      AuditLog.record!(
        actor: nil,
        actor_role: "system",
        action: "cms.content_promoted",
        target_type: "CmsContentPromotion",
        target_id: source_label,
        metadata: {
          source: source_label,
          counts: result[:counts].slice(*EVERGREEN_TABLES),
          flagged_unpromoted_media_count: flagged_count
        }
      )
    end

    {
      source: source_label,
      counts: result[:counts].slice(*EVERGREEN_TABLES),
      flagged_unpromoted_media_count: flagged_count,
      warnings: Array(result[:warnings])
    }
  end

  private

  def resolve_import_payload!(bundle_data:, bundle_path:, s3_key:)
    if !bundle_data.nil?
      parsed = bundle_data.is_a?(String) ? JSON.parse(bundle_data) : bundle_data
      return [ deep_stringify(parsed), "inline" ]
    end

    explicit_path = bundle_path.to_s.strip.presence || @env["CMS_PROMOTE_PATH"].to_s.strip.presence
    if explicit_path
      raise InvalidBundleError, "Promotion bundle file not found at '#{explicit_path}'." unless File.file?(explicit_path)

      parsed = JSON.parse(File.read(explicit_path))
      return [ deep_stringify(parsed), "file:#{File.basename(explicit_path)}" ]
    end

    object_path = s3_key.to_s.strip.presence
    object_path ||= @env.fetch("CMS_PROMOTE_KEY", DEFAULT_S3_KEY).to_s.strip
    raise InvalidBundleError, "Promotion bundle S3 key cannot be blank." if object_path.empty?

    parsed = CmsBundleStorage.get_json(key: object_path, storage_adapter: @storage_adapter)
    [ deep_stringify(parsed), "s3:#{object_path}" ]
  rescue JSON::ParserError => e
    raise InvalidBundleError, "Promotion bundle contains invalid JSON: #{e.message}"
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
