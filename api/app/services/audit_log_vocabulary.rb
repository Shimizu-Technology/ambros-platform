# The words the Activity log uses: which area each audit action belongs to, and a plain label for
# every stored field name. AuditLogPresenter builds its sentences from these.
module AuditLogVocabulary
  Area = Data.define(:key, :label, :phrase, :prefixes)

  # Matched by action prefix, first match wins. An action with no known prefix is shown under
  # System. `phrase` is how the area reads inside a sentence ("made a change in the Ambros site").
  AREAS = [
    Area.new(key: "staff", label: "Staff & roles", phrase: "Staff & roles",
             prefixes: %w[staff. staff_role. staff_security. notification_recipient.]),
    Area.new(key: "ambros", label: "Ambros site", phrase: "the Ambros site",
             prefixes: %w[homepage. site_settings. branch. announcement. brand. brand_category. history_milestone.
                          leadership_profile. contact_desk. community_initiative. curated_event. media_asset.
                          media_upload.]),
    Area.new(key: "current", label: "Current Guam", phrase: "Current Guam",
             prefixes: %w[event_candidate. promotion. email_campaign. member_list.]),
    Area.new(key: "careers", label: "HR & careers", phrase: "HR & careers", prefixes: %w[careers.]),
    Area.new(key: "inquiries", label: "Inquiries", phrase: "Inquiries", prefixes: %w[inquiry.]),
    Area.new(key: "rewards", label: "Rewards", phrase: "Rewards", prefixes: %w[reward_ legacy_rewards. pickup_ consumer. member.]),
    Area.new(key: "system", label: "System", phrase: "the system", prefixes: %w[preview. cms.])
  ].freeze

  AREAS_BY_KEY = AREAS.index_by(&:key).freeze
  FALLBACK_AREA = AREAS_BY_KEY.fetch("system")

  # Plain labels for the field names stored in `updated_fields`. A field missing here still reads
  # as words (see .field_label), never as a column name.
  FIELD_LABELS = {
    # Shared
    "title" => "title", "name" => "name", "body" => "text", "summary" => "summary",
    "description" => "description", "slug" => "web address", "active" => "shown or hidden",
    "sort_order" => "order", "position" => "order", "starts_at" => "start time", "ends_at" => "end time",
    "timezone" => "time zone", "branch_id" => "island", "media_id" => "photo", "photo_media_id" => "photo",
    "status" => "status", "is_sample" => "sample setting", "email" => "email", "phone" => "phone",
    "address" => "address", "full_name" => "name", "role_assignments" => "roles",
    # Announcements
    "cta_label" => "button text", "cta_url" => "button link",
    # Islands
    "hours_json" => "hours", "map_url" => "map link", "contact_email" => "email",
    "external_consumer_url" => "island website link", "external_consumer_label" => "island website button text",
    "crest_media_id" => "crest", "hero_media_id" => "main photo", "territory_code" => "territory",
    # Brands
    "supplier_name" => "supplier", "brand_family_id" => "brand family", "tasting_notes" => "tasting notes",
    "age_gate_21" => "21+ marker", "is_tobacco_corporate_only" => "tobacco setting",
    "logo_media_asset_id" => "logo", "hero_media_asset_id" => "main photo", "new_until" => "\"New\" badge date",
    "territory_slugs" => "islands it's sold on", "service_market_ids" => "markets", "external_url" => "website link",
    "featured" => "featured setting", "brand_category_id" => "division", "regulated_category" => "category type",
    # History, leadership, desks, community
    "year_label" => "year", "era_slug" => "era", "stop_location" => "place", "facts" => "facts",
    "generation_label" => "generation", "brand_category_slugs" => "divisions", "hours_text" => "hours",
    "whatsapp_e164" => "WhatsApp number", "uses_main_line" => "main line setting",
    "display_contact_name" => "contact person", "is_demo_placeholder" => "demo number setting",
    "metric_highlight" => "highlight number",
    # Events
    "site_scope" => "where it shows", "venue" => "venue", "rules_pdf_url" => "rules PDF",
    "partner_link_url" => "partner link", "source_kind" => "source", "giveaway" => "giveaway",
    # Photos
    "alt_text" => "photo description", "license_status" => "photo rights",
    "depicts_alcohol_or_tobacco" => "alcohol or tobacco marker", "needs_supplier_clearance" => "supplier clearance",
    "usage_scope" => "where it can be used", "shows_minors" => "minors marker", "object_key" => "file",
    "public_url" => "file link", "focal_point" => "focus point", "credit" => "credit",
    "supplier_approved_at" => "supplier approval date", "supplier_approved_by_staff_user_id" => "who recorded the supplier approval",
    "supplier_approval_note" => "supplier approval note",
    # Promotions and Rewards
    "official_rules_markdown" => "official rules", "sase_amoe_instructions" => "free-entry instructions",
    "og_image_approved" => "sharing image approval", "is_raffle_demo" => "prize drawing demo setting",
    "brand_ids" => "brands", "points_cost" => "points cost", "stock_qty" => "stock",
    "per_member_limit" => "limit per member", "draw_at" => "draw date", "official_rules_url" => "official rules link",
    "image_path" => "photo", "image_alt" => "photo description", "short_name" => "short name",
    "village" => "village", "sizes_json" => "sizes", "kind" => "type",
    "on_ladder" => "points ladder", "is_new" => "\"New\" badge", "image_framed" => "photo frame",
    "also_in_categories" => "extra shop categories", "pickup_weekdays" => "pickup days", "pickup_slots" => "pickup times",
    "closed_dates" => "closed dates", "visit_window_capacity" => "visits per pickup time",
    "rewards_daily_points_cap" => "daily points limit", "rewards_visit_window_minutes" => "visit window length",
    "rewards_visit_days_ahead" => "days ahead members can book", "rewards_visit_lead_minutes" => "booking lead time",
    "rewards_visit_same_day" => "same-day booking",
    "rewards_missed_visit_policy" => "missed visit rule",
    "prize_content_attested" => "prize check", "category_id" => "shop category", "category" => "shop category",
    # Careers
    "department" => "department", "employment_type" => "job type", "location_label" => "location",
    "responsibilities" => "responsibilities", "qualifications" => "qualifications",
    "compensation_note" => "pay note", "custom_fields_json" => "questions", "printable_pdf_url" => "printable PDF",
    "published_at" => "publish date", "closes_at" => "closing date",
    "application_form_template_id" => "application form", "fields_json" => "questions",
    "internal_notes" => "internal notes", "retain_until" => "keep-until date", "legal_hold_at" => "legal hold",
    "legal_hold_reason" => "legal hold reason", "reviewed_by_staff_user_id" => "reviewer",
    "closed_reason" => "decision", "decided_at" => "decision date", "closed_at" => "closed date",
    # Inquiries
    "assigned_team" => "team", "assigned_to_staff_user_id" => "assigned person",
    "closing_outcome" => "how it ended",
    # Homepage
    "hero_eyebrow" => "small line above the headline", "hero_headline" => "headline",
    "hero_subheadline" => "line under the headline", "hero_then_label" => "\"then\" label",
    "hero_now_label" => "\"now\" label", "hero_then_media_id" => "\"then\" photo",
    "hero_now_media_id" => "\"now\" photo", "hero_mosaic_target_media_id" => "mosaic center photo",
    "hero_mosaic_caption" => "mosaic caption", "hero_mosaic_tiles" => "mosaic photos",
    "brands_door_media_id" => "brands photo", "team_media_id" => "team photo",
    "team_media_caption" => "team photo caption", "footer_greeting" => "footer greeting",
    "current_guam_bridge_copy" => "Current Guam link text",
    "then_now_heading" => "\"Then and now\" heading", "then_now_lede" => "\"Then and now\" line",
    "then_caption_title" => "\"then\" caption heading", "then_caption_text" => "\"then\" caption",
    "now_caption_title" => "\"now\" caption heading", "now_caption_text" => "\"now\" caption",
    "company_cards" => "island company cards", "founder_media_id" => "founder portrait",
    "founder_family_media_id" => "founder family photo",
    "map_stop" => "place on the map", "big_number" => "big number", "big_number_caption" => "words under the big number",
    # Member emails (slice N4)
    "subject" => "subject line", "preheader" => "preview line", "body_markdown" => "email text",
    "segment" => "who gets it",
    # Legal pages
    "terms_markdown" => "Terms of Use", "privacy_markdown" => "Privacy Policy",
    "applicant_privacy_notice" => "applicant privacy notice",
    "eeo_statement" => "equal opportunity statement", "accommodation_contact" => "accommodation contact",
    "current_terms_markdown" => "Current Guam Terms", "current_privacy_markdown" => "Current Guam Privacy",
    "current_official_rules_markdown" => "Current Guam Official Rules",
    "current_support_email" => "member support email", "current_support_phone" => "member support phone",
    "current_support_label" => "member support label",
    "responsible_drinking_notice" => "responsible drinking notice", "age_gate_copy_version" => "age check"
  }.freeze

  module_function

  def area_for(action)
    action = action.to_s
    AREAS.find { |area| area.prefixes.any? { |prefix| action.start_with?(prefix) } } || FALLBACK_AREA
  end

  # Narrows an AuditLog relation to one area, matching the same prefixes as .area_for. System also
  # takes every action no other area claims, so an action added later is never lost from the filter.
  def scope_for_area(relation, key)
    area = AREAS_BY_KEY.fetch(key)
    if area == FALLBACK_AREA
      others = AREAS.reject { |candidate| candidate == FALLBACK_AREA }.flat_map(&:prefixes)
      relation.where(prefix_sql(area.prefixes, "OR")).or(relation.where.not(prefix_sql(others, "OR")))
    else
      relation.where(prefix_sql(area.prefixes, "OR"))
    end
  end

  def prefix_sql(prefixes, joiner)
    clauses = prefixes.map { "audit_logs.action LIKE ?" }
    patterns = prefixes.map { |prefix| "#{ActiveRecord::Base.sanitize_sql_like(prefix)}%" }
    ActiveRecord::Base.sanitize_sql_array([ "(#{clauses.join(" #{joiner} ")})", *patterns ])
  end

  def field_label(field)
    field = field.to_s
    FIELD_LABELS.fetch(field) do
      field.sub(/_(id|ids|json|markdown|url|e164|at)\z/, "").tr("_", " ").strip.presence || "details"
    end
  end
end
