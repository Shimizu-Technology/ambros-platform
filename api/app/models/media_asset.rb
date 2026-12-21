require "uri"

class MediaAsset < ApplicationRecord
  include TriggersNetlifyRebuild

  # The ones a slot rule reads (MediaSlots), so a change re-runs the attachment guard.
  SLOT_RULE_ATTRIBUTES = %w[
    depicts_alcohol_or_tobacco needs_supplier_clearance shows_minors usage_scope license_status status
  ].freeze
  LICENSE_STATUSES = %w[placeholder needs_rights licensed ambros_official].freeze
  UNSERVEABLE_PRODUCTION_LICENSE_STATUSES = %w[placeholder needs_rights].freeze
  USAGE_SCOPES = %w[open_corporate gated_alcohol archival_corporate current_guam].freeze
  OPEN_CORPORATE_HERO_SCOPES = %w[open_corporate archival_corporate].freeze
  DEV_FALLBACK_MEDIA_HOSTS = %w[media.shimizu-technology.com media.ambrosguam.com].freeze
  DEV_FALLBACK_S3_HOST_REGEX = /\A[a-z0-9][a-z0-9.-]*\.s3\.ap-southeast-1\.amazonaws\.com\z/
  # Upload lifecycle (slice M1). Rows that predate uploads are `ready`. Only `ready` photos reach a
  # picker or a public page; `archived` ones stay in the table for the record.
  STATUSES = %w[processing ready refused archived].freeze
  KINDS = %w[image document].freeze
  VARIANT_NAMES = %w[thumb medium large].freeze
  CLEARED_LICENSE_STATUSES = %w[licensed ambros_official].freeze
  # Slice M-Rights (PLAN decision 2): trusted editors mark the photos Ambros took itself; only the
  # licenses that rest on someone else's say-so (permission, a supplier's approval) need media.rights.
  RIGHTS_GATED_LICENSE_STATUSES = %w[licensed].freeze
  # "Supplier photo, approved" (slice M-Rights): set together, carried through a replacement.
  SUPPLIER_APPROVAL_ATTRIBUTES = %w[supplier_approved_at supplier_approved_by_staff_user_id supplier_approval_note].freeze
  SUPPLIER_APPROVAL_NOTE_MAX = 300
  FOCAL_POINT_FORMAT = HeroMosaicTile::FOCAL_POINT_FORMAT
  ALT_TEXT_MAX = 250
  NOT_READY_MESSAGE = "must be a finished photo (still processing, refused or archived)".freeze
  # What staff answer about a photo (alt text and the plain classification questions). Uploads,
  # edits and replacements accept exactly these.
  CLASSIFICATION_ATTRIBUTES = %w[
    alt_text license_status usage_scope depicts_alcohol_or_tobacco needs_supplier_clearance shows_minors
    focal_point credit
  ].freeze

  belongs_to :uploaded_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :supplier_approved_by_staff_user, class_name: "StaffUser", optional: true

  before_validation :normalize_fields
  # On assignment, not just before validation, so the media.rights check (clearance_change?) sees
  # the value that will be saved: "licensed " is "licensed".
  normalizes :license_status, :usage_scope, with: ->(value) { value.to_s.strip }

  validates :object_key, presence: true, uniqueness: true
  validates :alt_text, presence: true, length: { maximum: ALT_TEXT_MAX }
  validates :status, inclusion: { in: STATUSES }
  validates :kind, inclusion: { in: KINDS }
  validates :focal_point, format: { with: FOCAL_POINT_FORMAT, message: "must look like \"50% 40%\"" }, allow_nil: true
  validates :credit, length: { maximum: 200 }, allow_nil: true
  validates :supplier_approval_note, length: { maximum: SUPPLIER_APPROVAL_NOTE_MAX }, allow_nil: true
  validates :license_status, presence: true, inclusion: { in: LICENSE_STATUSES }
  validates :usage_scope, presence: true, inclusion: { in: USAGE_SCOPES }
  validates :depicts_alcohol_or_tobacco, inclusion: { in: [ true, false ] }
  validates :needs_supplier_clearance, inclusion: { in: [ true, false ] }
  validates :shows_minors, inclusion: { in: [ true, false ] }

  validate :validate_public_url, if: -> { public_url.present? }
  validate :refuse_alcohol_or_tobacco_in_open_corporate
  validate :refuse_invalidating_attached_slots, on: :update, unless: :defer_attached_slot_guard

  # The foreign key clears the target before after_commit can see it.
  before_destroy { @was_visible_hero = hero_target? && open_page_payload.present? }

  # Issue #52: CmsSeedBundleLoader saves every photo before the records that use it, so a bundle that
  # flags a photo and takes it off a record would trip the guard halfway. The loader sets this, then
  # runs check_attached_slots! once the whole bundle is in.
  attr_accessor :defer_attached_slot_guard

  scope :ready, -> { where(status: "ready") }
  # Slice M-Rights: the approval queue. Finished photos the live site won't show until the Owner or a
  # marketing lead approves them (rights not cleared, or the supplier hasn't approved yet).
  scope :waiting_for_approval, lambda {
    ready.where(license_status: UNSERVEABLE_PRODUCTION_LICENSE_STATUSES).or(ready.where(needs_supplier_clearance: true))
  }

  scope :open_corporate_eligible, lambda { |mode: PlatformMode.current|
    relation = ready.where(usage_scope: OPEN_CORPORATE_HERO_SCOPES, depicts_alcohol_or_tobacco: false, shows_minors: false)
    if mode.to_s == "production"
      relation = relation
        .where.not(license_status: UNSERVEABLE_PRODUCTION_LICENSE_STATUSES)
        .where(needs_supplier_clearance: false)
    end
    relation
  }

  # Open-page safety rule (p1.13). This is the ONE definition every open-page photo slot
  # the homepage owns uses: the mosaic tiles, the hero target photo, the brands-door and
  # team photos, and the company crests on the road and companies row. It backs the
  # HeroMosaicTile / SiteSetting validations (admin writes 422, seed loader errors), the
  # public read-time filter (`open_page_payload`), the build-time prerender (it only ever
  # sees what the public endpoint returns) and the production promoter. A photo must be an
  # open/archival corporate scope and must never depict alcohol or tobacco, need supplier
  # clearance, or show minors; production additionally needs a cleared license.
  OPEN_PAGE_REFUSAL_FLAGS = %w[depicts_alcohol_or_tobacco needs_supplier_clearance shows_minors].freeze
  MOSAIC_REFUSAL_FLAGS = OPEN_PAGE_REFUSAL_FLAGS

  scope :open_page_safe, lambda { |mode: PlatformMode.current|
    relation = ready.where(
      usage_scope: OPEN_CORPORATE_HERO_SCOPES,
      depicts_alcohol_or_tobacco: false,
      needs_supplier_clearance: false,
      shows_minors: false
    )
    relation = relation.where.not(license_status: UNSERVEABLE_PRODUCTION_LICENSE_STATUSES) if mode.to_s == "production"
    relation
  }
  scope :mosaic_safe, ->(mode: PlatformMode.current) { open_page_safe(mode: mode) }

  def open_page_refusal_reasons
    reasons = status_refusal_reasons
    unless OPEN_CORPORATE_HERO_SCOPES.include?(usage_scope)
      reasons << "must use open_corporate or archival_corporate usage_scope"
    end
    reasons << "cannot depict alcohol or tobacco" if depicts_alcohol_or_tobacco?
    reasons << "cannot need supplier clearance" if needs_supplier_clearance?
    reasons << "cannot show minors" if shows_minors?
    reasons
  end

  alias_method :mosaic_refusal_reasons, :open_page_refusal_reasons

  def open_page_safe?(mode: PlatformMode.current)
    open_page_refusal_reasons.empty? && serveable_in_current_mode?(mode: mode)
  end
  alias_method :mosaic_safe?, :open_page_safe?

  # Strict payload for the homepage-owned open slots (see the rule above).
  def open_page_payload(mode: PlatformMode.current)
    return nil unless open_page_safe?(mode: mode)

    payload = public_payload(mode: mode, for_open_corporate: true)
    payload if payload && payload[:url].to_s.start_with?("https://")
  end

  # Every other open-corporate slot (milestones, community, events, branch heroes, then/now,
  # and every OG image). Minors never show on an open page; supplier-clearance photos stay
  # visible in preview only, as items on the pre-production sign-off list (spec §2 item 6).
  def open_corporate_refusal_reasons
    reasons = status_refusal_reasons
    unless OPEN_CORPORATE_HERO_SCOPES.include?(usage_scope)
      reasons << "must use open_corporate or archival_corporate usage_scope"
    end
    reasons << "cannot depict alcohol or tobacco" if depicts_alcohol_or_tobacco?
    reasons << "cannot show minors" if shows_minors?
    reasons
  end

  def open_corporate_hero_eligible?
    open_corporate_refusal_reasons.empty?
  end

  # Brand directory and brand detail slot rule (spec v8 §4.0 media split). The Ambros site
  # has no age gate, so alcohol brands show their logos and product imagery on /brands and
  # /brands/:slug, and only there: the homepage-owned slots keep `open_page_safe?`.
  #
  # - Tobacco listings never carry imagery (the brand validation and the DB check constraint
  #   refuse the attachment too).
  # - Beer, wine and liquor brands accept open/archival corporate media that shows no
  #   alcohol or tobacco, or `gated_alcohol` media. That scope means alcohol brand imagery,
  #   so it is the only way alcohol imagery reaches a page. An open or archival asset that
  #   is flagged as depicting alcohol or tobacco could be tobacco, so it stays refused.
  # - Every other brand keeps the open-corporate rule above.
  # - Minors never show; production additionally needs a cleared license.
  #
  # The brand validation (admin writes, the seed loader and promotion imports), the
  # attached-asset update guard below, the production promoter export and the public brand
  # list and detail payloads all use this one rule. A brand's OG image does not: social
  # unfurls travel beyond the brand pages, so it keeps the stricter open-corporate rule.
  BRAND_PAGE_ALCOHOL_SCOPES = %w[gated_alcohol].freeze

  def brand_page_refusal_reasons(brand)
    return [ "cannot be shown on a tobacco listing (tobacco stays text-only)" ] if brand.nil? || brand.tobacco_listing?

    reasons = status_refusal_reasons
    reasons << "cannot show minors" if shows_minors?
    if brand.alcohol_brand? && BRAND_PAGE_ALCOHOL_SCOPES.include?(usage_scope)
      return reasons
    end

    unless OPEN_CORPORATE_HERO_SCOPES.include?(usage_scope)
      reasons << if brand.alcohol_brand?
        "must use open_corporate, archival_corporate or gated_alcohol usage_scope on an alcohol brand"
      else
        "must use open_corporate or archival_corporate usage_scope for non-alcohol brands"
      end
    end
    if depicts_alcohol_or_tobacco?
      reasons << if brand.alcohol_brand?
        "can depict alcohol on an alcohol brand only with the gated_alcohol usage_scope (tobacco imagery is refused everywhere)"
      else
        "cannot depict alcohol or tobacco on a non-alcohol brand"
      end
    end
    reasons
  end

  def brand_page_safe?(brand, mode: PlatformMode.current)
    brand_page_refusal_reasons(brand).empty? && serveable_in_current_mode?(mode: mode)
  end

  # Payload for a brand's logo or hero on the brands directory and the brand detail page.
  def brand_page_payload(brand, mode: PlatformMode.current)
    return nil unless brand_page_safe?(brand, mode: mode)

    public_payload(mode: mode)
  end

  def serveable_in_current_mode?(mode: PlatformMode.current)
    return true unless mode.to_s == "production"

    !UNSERVEABLE_PRODUCTION_LICENSE_STATUSES.include?(license_status) && !needs_supplier_clearance?
  end

  def serveable_in_production?
    serveable_in_current_mode?(mode: "production")
  end

  def resolved_url
    return public_url if public_url.present?

    cdn_base = ENV["MEDIA_CDN_BASE_URL"].to_s.strip
    return nil if cdn_base.empty?

    "#{cdn_base.chomp('/')}/#{object_key.delete_prefix('/')}"
  end

  def ready?
    status == "ready"
  end

  # Anything other than a finished, unarchived photo is refused by every slot rule.
  def status_refusal_reasons
    ready? ? [] : [ "must be a finished photo (status is #{status})" ]
  end

  def variant_key(name)
    variants.is_a?(Hash) ? variants[name.to_s].to_s.presence : nil
  end

  # URL of a processed size, or the original file for photos that predate uploads.
  def variant_url(name)
    key = variant_key(name)
    return resolved_url if key.nil?

    cdn_base = ENV["MEDIA_CDN_BASE_URL"].to_s.strip
    cdn_base.empty? ? nil : "#{cdn_base.chomp('/')}/#{key}"
  end

  # The stored sizes with their pixel dimensions, smallest first, so a page can let the browser pick
  # one. Empty for a photo with one file (it predates uploads), which is served from its url alone.
  # `width` and `height` are the large size's; the others were shrunk from it, never enlarged, so a
  # small original has sizes of equal width: the one packed at the higher quality is listed.
  def public_sizes
    return [] unless ready? && width.to_i.positive? && height.to_i.positive?

    sizes = VARIANT_NAMES.filter_map do |name|
      url = variant_url(name) if variant_key(name)
      next if url.nil?

      scale = [ MediaImageProcessor::SIZES.fetch(name).fdiv([ width, height ].max), 1 ].min
      { name: name, url: url, width: (width * scale).round, height: (height * scale).round }
    end
    sizes.group_by { |size| size[:width] }.map do |_width, same|
      same.max_by { |size| MediaImageProcessor::WEBP_QUALITY.fetch(size[:name]) }.except(:name)
    end
  end

  # The small size an admin list row shows (the photo picker's thumbnail); nil until finished.
  def list_thumb_url
    ready? ? variant_url("thumb") : nil
  end

  # A record's chosen photo as an admin list shows it: enough for a thumbnail, nothing else.
  def list_thumb_payload
    { id: id, url: ready? ? resolved_url : nil, thumb_url: list_thumb_url, alt_text: alt_text,
      waiting_for_approval: waiting_for_approval? }
  end

  # True when this change needs media.rights (the Owner and marketing leads): it clears the photo on
  # someone else's say-so ("We have permission", or a supplier approval: needs_supplier_clearance
  # going from true to false, or an approval recorded), or it undoes such a decision (a recorded
  # approval or "We have permission" changed or taken away). "Ambros owns it" is not one: trusted
  # editors mark Ambros's own photos themselves (slice M-Rights, PLAN decision 2).
  def clearance_change?
    license_cleared = RIGHTS_GATED_LICENSE_STATUSES.include?(license_status.to_s.strip) && (new_record? || license_status_changed?)
    supplier_cleared = persisted? && needs_supplier_clearance_changed? && needs_supplier_clearance_was == true &&
                       !needs_supplier_clearance?
    approval_recorded = supplier_approved_at.present? && (new_record? || supplier_approved_at_changed?)
    license_cleared || supplier_cleared || approval_recorded || rights_decision_undone?
  end

  # A rights holder's decision changed: anything about a recorded supplier approval, or a photo
  # moved off "We have permission".
  def rights_decision_undone?
    return false unless persisted?

    approval_touched = supplier_approved_at_was.present? &&
                       (%w[supplier_approved_at supplier_approval_note license_status needs_supplier_clearance] & changed).any?
    license_left = RIGHTS_GATED_LICENSE_STATUSES.include?(license_status_was.to_s) && license_status_changed?
    approval_touched || license_left
  end

  # "Supplier photo, approved" (slice M-Rights): the supplier said yes, so the photo is cleared, and
  # who recorded it, when and how it came in are kept. The caller checks media.rights first.
  def record_supplier_approval(staff_user, note)
    self.needs_supplier_clearance = false
    self.license_status = "licensed"
    self.supplier_approved_at = Time.current
    self.supplier_approved_by_staff_user = staff_user
    self.supplier_approval_note = note.to_s.strip.presence
  end

  def supplier_approved?
    supplier_approved_at.present?
  end

  # After a save: audit a supplier approval recorded or withdrawn (explicitly, or because the photo
  # went back to waiting on the supplier or to another owner).
  def audit_supplier_approval_change!(actor:, request_id: nil)
    return unless saved_change_to_supplier_approved_at?

    before, after = saved_change_to_supplier_approved_at
    action = if after.present? then "media_asset.supplier_approved"
    elsif before.present? then "media_asset.supplier_approval_withdrawn"
    end
    return if action.nil?

    AuditLog.record!(actor: actor, action: action, target_type: "MediaAsset", target_id: id,
                     metadata: after.present? ? { with_note: supplier_approval_note.present? } : {},
                     request_id: request_id)
  end

  # The fields the last save changed, for an audit entry (callbacks included).
  def saved_field_names
    (saved_changes.keys - %w[updated_at]).sort
  end

  # An approval belongs to "Supplier photo, approved": a photo moved back to waiting on the supplier,
  # or to another owner, no longer carries it.
  def forget_supplier_approval
    self.supplier_approved_at = nil
    self.supplier_approved_by_staff_user = nil
    self.supplier_approval_note = nil
  end

  # The live site won't show it until it's approved, in any mode (preview shows it meanwhile).
  def waiting_for_approval?
    ready? && !cleared_for_live?
  end

  # Shown on the live site as far as rights go: a cleared license and no supplier approval pending.
  def cleared_for_live?
    CLEARED_LICENSE_STATUSES.include?(license_status.to_s.strip) && !needs_supplier_clearance?
  end

  # Plain sentences for staff, one per problem; never Rails's "Field message" form. Errors added as
  # whole sentences (`plain: true`) pass through as they are.
  PLAIN_ERRORS = {
    alt_text: { blank: "Describe the photo for someone who can't see it.",
                too_long: "Keep the photo description under #{ALT_TEXT_MAX} characters." },
    license_status: "Choose where the photo came from.",
    usage_scope: "Choose where the photo will be used.",
    depicts_alcohol_or_tobacco: "A photo that shows alcohol or tobacco can't be marked for open Ambros pages. " \
                                "Mark it as an alcohol brand photo or Current Guam creative instead.",
    needs_supplier_clearance: "Answer whether a supplier sent the photo.",
    shows_minors: "Answer whether anyone in the photo could be under 21.",
    focal_point: "Set the focus point as two percentages, like \"50% 40%\".",
    credit: "Keep the photo credit under 200 characters.",
    supplier_approval_note: "Keep the approval note under #{SUPPLIER_APPROVAL_NOTE_MAX} characters."
  }.freeze
  PLAIN_ERROR_FALLBACK = "This photo couldn't be saved. Check its answers and try again.".freeze

  def plain_error_messages
    errors.map do |error|
      next error.message if error.options[:plain]

      words = PLAIN_ERRORS[error.attribute]
      words = words[error.type] || words.values.first if words.is_a?(Hash)
      words || PLAIN_ERROR_FALLBACK
    end.uniq
  end

  def admin_payload
    {
      id: id,
      status: status,
      kind: kind,
      object_key: object_key,
      public_url: public_url,
      url: ready? ? resolved_url : nil,
      thumb_url: ready? ? variant_url("thumb") : nil,
      variants: VARIANT_NAMES.to_h { |name| [ name, ready? && variant_key(name) ? variant_url(name) : nil ] },
      alt_text: alt_text,
      focal_point: focal_point,
      credit: credit,
      original_filename: original_filename,
      content_type: content_type,
      byte_size: byte_size,
      width: width,
      height: height,
      refusal_reason: refusal_reason,
      license_status: license_status,
      depicts_alcohol_or_tobacco: depicts_alcohol_or_tobacco,
      needs_supplier_clearance: needs_supplier_clearance,
      shows_minors: shows_minors,
      usage_scope: usage_scope,
      serveable_in_current_mode: serveable_in_current_mode?,
      cleared_for_live: cleared_for_live?,
      waiting_for_approval: waiting_for_approval?,
      supplier_approved_at: supplier_approved_at&.iso8601,
      supplier_approved_by: supplier_approved_by_staff_user&.full_name,
      supplier_approval_note: supplier_approval_note,
      mosaic_safe: open_page_safe?,
      open_page_safe: open_page_safe?,
      processed_at: processed_at&.iso8601,
      replaced_at: replaced_at&.iso8601,
      archived_at: archived_at&.iso8601,
      created_at: created_at&.iso8601,
      updated_at: updated_at&.iso8601
    }
  end

  def public_payload(mode: PlatformMode.current, for_open_corporate: false)
    return nil unless ready?
    return nil unless serveable_in_current_mode?(mode: mode)
    return nil if for_open_corporate && !open_corporate_hero_eligible?

    {
      id: id,
      object_key: object_key,
      url: resolved_url,
      alt_text: alt_text,
      license_status: license_status,
      usage_scope: usage_scope
    }
  end

  # Issue #52: the attachment guard, run after the photo was saved with defer_attached_slot_guard
  # and every record in the bundle points where it should. `originals`: the photo's values from
  # before the import (its changed_attributes before that save). Raises RecordInvalid when a record
  # still using it would be left with a photo it can't use.
  def check_attached_slots!(originals)
    return if (originals.keys & SLOT_RULE_ATTRIBUTES).empty?

    errors.clear
    add_attached_slot_errors(originals)
    raise ActiveRecord::RecordInvalid, self if errors.any?
  end

  private

  def hero_target?
    SiteSetting.exists?(hero_mosaic_target_media_id: id)
  end

  def prerendered_hero_changed?
    return @was_visible_hero if destroyed?
    return false if previously_new_record? # Selecting a new photo changes SiteSetting itself.

    changes = saved_changes.slice(*SLOT_RULE_ATTRIBUTES, "alt_text", "public_url", "object_key")
    return false if changes.empty? || !hero_target?

    # The build keeps only URL and alt text. Reuse the public eligibility rules on both
    # versions so changing between two equally eligible licenses doesn't cost a build.
    previous = dup
    previous.assign_attributes(changes.transform_values(&:first))
    previous.open_page_payload&.slice(:url, :alt_text) != open_page_payload&.slice(:url, :alt_text)
  end

  def normalize_fields
    self.object_key = object_key.to_s.strip
    self.public_url = public_url.to_s.strip.presence
    self.alt_text = alt_text.to_s.strip
    self.license_status = license_status.to_s.strip if license_status.present?
    self.usage_scope = usage_scope.to_s.strip if usage_scope.present?
    self.focal_point = focal_point.to_s.strip.presence
    self.credit = credit.to_s.strip.presence
    self.supplier_approval_note = supplier_approval_note.to_s.strip.presence
    forget_supplier_approval if supplier_approved? && (needs_supplier_clearance? || license_status != "licensed")
  end


  def validate_public_url
    uri = URI.parse(public_url)
    unless uri.is_a?(URI::HTTPS) && uri.host.present?
      errors.add(:public_url, "must be a valid https:// URL")
      return
    end

    return if allowed_media_host?(uri.host.downcase)

    errors.add(:public_url, "host must be a configured media host")
  rescue URI::InvalidURIError
    errors.add(:public_url, "must be a valid https:// URL")
  end

  def allowed_media_host?(host)
    configured = configured_media_hosts
    return configured.include?(host) if configured.any?
    return false if Rails.env.production?

    DEV_FALLBACK_MEDIA_HOSTS.include?(host) || host.match?(DEV_FALLBACK_S3_HOST_REGEX)
  end

  def configured_media_hosts
    hosts = []

    cdn_base = ENV["MEDIA_CDN_BASE_URL"].to_s.strip
    if cdn_base.present?
      begin
        cdn_uri = URI.parse(cdn_base)
        hosts << cdn_uri.host.downcase if cdn_uri.respond_to?(:host) && cdn_uri.host.present?
      rescue URI::InvalidURIError
        # Ignore malformed env var
      end
    end

    bucket = ENV["AWS_S3_MEDIA_BUCKET"].to_s.strip
    if bucket.present?
      region = ENV["AWS_S3_MEDIA_REGION"].to_s.strip.presence || ENV["AWS_REGION"].to_s.strip.presence || "ap-southeast-1"
      hosts << "#{bucket}.s3.#{region}.amazonaws.com".downcase
      hosts << "#{bucket}.s3.amazonaws.com".downcase
    end

    hosts.uniq
  end

  def refuse_alcohol_or_tobacco_in_open_corporate
    return unless depicts_alcohol_or_tobacco? && usage_scope == "open_corporate"

    errors.add(:depicts_alcohol_or_tobacco, "cannot be true for open_corporate media slots")
  end

  # The attachment guard (slice M1). A classification edit, a status change or a replaced file
  # must never leave this photo attached where it's no longer allowed. Every one of the 19 foreign
  # keys is checked with its own slot rule (MediaSlots). Only problems this change introduces are
  # refused, so a photo that was attached before a rule tightened can still get, say, a better
  # description. Each error names the place and the reason, and is filed under the field that
  # caused it so the admin can point at it.
  GUARD_REASON_FIELDS = {
    "marked for" => :usage_scope, "alcohol or tobacco" => :depicts_alcohol_or_tobacco,
    "supplier approval" => :needs_supplier_clearance, "under 21" => :shows_minors,
    "rights aren't cleared" => :license_status
  }.freeze

  def refuse_invalidating_attached_slots
    return unless persisted?
    return unless SLOT_RULE_ATTRIBUTES.any? { |attr| will_save_change_to_attribute?(attr) }

    add_attached_slot_errors(changed_attributes)
  end

  # `originals`: what the changed attributes were before (changed_attributes).
  def add_attached_slot_errors(originals)
    # Lock this photo's row before looking for attachments: an attaching save re-reads the photo
    # FOR SHARE (MediaSlotAttachment), so the two serialize and neither misses the other.
    self.class.lock.where(id: id).pick(:id)
    before = dup.tap { |copy| copy.assign_attributes(originals) }
    MediaSlots.usages_for(self).each do |usage|
      introduced = MediaSlots.refusal_reasons(self, usage.slot, brand: usage.brand, hidden: usage.hidden) -
                   MediaSlots.refusal_reasons(before, usage.slot, brand: usage.brand, hidden: usage.hidden)
      introduced.each do |reason|
        field = GUARD_REASON_FIELDS.find { |fragment, _| reason.include?(fragment) }&.last || :status
        errors.add(field, "#{usage.label} uses this photo, and #{reason}. Choose a different photo there first.",
                   plain: true)
      end
    end
  end
end
