# Every place a photo can be attached, in one table (slice M1). Each slot names:
# - the section permission(s) that may pick and upload for it (option (a): managing a section that
#   has a photo slot is enough; browsing and editing the whole library stays under media.assets);
# - its safety rule, worded as plain reasons;
# - the foreign keys that attach a photo to it (USAGES, all 19 keys into media_assets).
#
# The pickers, the upload slot check, "Where it's used", archive and the attachment guard in
# MediaAsset all read this table, so a slot can't be added in one place and missed in another.
# The rules mirror the model checks they sit beside (MediaAsset#open_page_refusal_reasons,
# #open_corporate_refusal_reasons, #brand_page_refusal_reasons, Promotion#hero_refusal_reasons);
# spec/models/media_asset_slot_guard_spec.rb keeps them, the SQL picker scope and every model's
# attach validation in agreement.
class MediaSlots
  Slot = Data.define(:key, :label, :phrase, :permissions, :target, :rule)
  Usage = Data.define(:slot, :label, :section, :record_type, :record_id, :brand, :hidden)
  Attachment = Data.define(:model, :column, :slot, :field_label, :section, :record_label)

  OPEN_SCOPES = MediaAsset::OPEN_CORPORATE_HERO_SCOPES
  EVENT_PERMISSIONS = %w[ambros.events current.events].freeze

  SLOTS = [
    Slot.new(key: "homepage", label: "Homepage", phrase: "the homepage", permissions: %w[ambros.homepage], target: nil, rule: :open_page),
    # The founder story's portrait and family photo (homepage and /about): archival prints, so the
    # open-corporate rule, like the history stops they used to be guessed from (slice W2).
    Slot.new(key: "founder", label: "Founder story photo", phrase: "the founder story", permissions: %w[ambros.homepage], target: nil,
             rule: :open_corporate),
    Slot.new(key: "leadership", label: "Leadership portrait", phrase: "leadership portraits", permissions: %w[ambros.leadership], target: nil, rule: :open_page),
    Slot.new(key: "history", label: "History main photo", phrase: "history main photos", permissions: %w[ambros.history], target: nil, rule: :open_corporate),
    Slot.new(key: "history_photo", label: "History small photo", phrase: "history small photos", permissions: %w[ambros.history], target: nil, rule: :open_page),
    Slot.new(key: "community", label: "Community program", phrase: "community programs", permissions: %w[ambros.community], target: nil, rule: :open_corporate),
    Slot.new(key: "event", label: "Event", phrase: "events", permissions: EVENT_PERMISSIONS, target: nil, rule: :open_corporate),
    Slot.new(key: "event_21", label: "21+ event", phrase: "21+ events", permissions: EVENT_PERMISSIONS, target: nil, rule: :adult_promo),
    Slot.new(key: "island_hero", label: "Island main photo", phrase: "island main photos", permissions: %w[ambros.branches], target: :branch, rule: :open_corporate),
    Slot.new(key: "island_crest", label: "Island crest", phrase: "island crests", permissions: %w[ambros.branches], target: :branch, rule: :open_page),
    Slot.new(key: "brand", label: "Brand page", phrase: "brand pages", permissions: %w[ambros.brands], target: :brand, rule: :brand_page),
    Slot.new(key: "promotion_hero", label: "Promotion", phrase: "promotions", permissions: %w[current.promotions], target: nil, rule: :adult_promo),
    Slot.new(key: "reward_item", label: "Rewards item", phrase: "Rewards items", permissions: %w[current.rewards_catalog], target: nil, rule: :adult_promo)
  ].index_by(&:key).freeze

  # The 19 foreign keys into media_assets (structure.sql). A curated event's slot depends on its
  # 21+ setting, so its `slot` is a lambda.
  ATTACHMENTS = [
    Attachment.new(model: "SiteSetting", column: :founder_media_id, slot: "founder", field_label: "founder portrait", section: "homepage", record_label: nil),
    Attachment.new(model: "SiteSetting", column: :founder_family_media_id, slot: "founder", field_label: "founder family photo", section: "homepage",
                   record_label: nil),
    Attachment.new(model: "SiteSetting", column: :hero_then_media_id, slot: "homepage", field_label: "then photo", section: "homepage", record_label: nil),
    Attachment.new(model: "SiteSetting", column: :hero_now_media_id, slot: "homepage", field_label: "now photo", section: "homepage", record_label: nil),
    Attachment.new(model: "SiteSetting", column: :hero_mosaic_target_media_id, slot: "homepage", field_label: "hero photo", section: "homepage", record_label: nil),
    Attachment.new(model: "SiteSetting", column: :brands_door_media_id, slot: "homepage", field_label: "brands door photo", section: "homepage", record_label: nil),
    Attachment.new(model: "SiteSetting", column: :team_media_id, slot: "homepage", field_label: "team photo", section: "homepage", record_label: nil),
    Attachment.new(model: "HeroMosaicTile", column: :media_asset_id, slot: "homepage", field_label: "mosaic tile", section: "homepage", record_label: nil),
    Attachment.new(model: "LeadershipProfile", column: :photo_media_id, slot: "leadership", field_label: "portrait", section: "leadership", record_label: :name),
    Attachment.new(model: "HistoryMilestone", column: :media_id, slot: "history", field_label: "main photo", section: "history", record_label: :title),
    Attachment.new(model: "HistoryMilestone", column: :photo_media_id, slot: "history_photo", field_label: "small photo", section: "history", record_label: :title),
    Attachment.new(model: "CommunityInitiative", column: :media_id, slot: "community", field_label: "photo", section: "events", record_label: :title),
    Attachment.new(model: "CuratedEvent", column: :media_id, slot: ->(event) { event.age_gate_21? ? "event_21" : "event" },
                   field_label: "photo", section: "events", record_label: :title),
    Attachment.new(model: "Branch", column: :hero_media_id, slot: "island_hero", field_label: "main photo", section: "branches", record_label: :name),
    Attachment.new(model: "Branch", column: :crest_media_id, slot: "island_crest", field_label: "crest", section: "branches", record_label: :name),
    Attachment.new(model: "Brand", column: :logo_media_asset_id, slot: "brand", field_label: "logo", section: "brands", record_label: :name),
    Attachment.new(model: "Brand", column: :hero_media_asset_id, slot: "brand", field_label: "main photo", section: "brands", record_label: :name),
    Attachment.new(model: "Promotion", column: :hero_media_id, slot: "promotion_hero", field_label: "main photo", section: "promotions", record_label: :title),
    Attachment.new(model: "RewardItem", column: :media_id, slot: "reward_item", field_label: "photo", section: "rewards_shop", record_label: :title)
  ].freeze

  RECORD_WORDS = {
    "SiteSetting" => "Homepage", "HeroMosaicTile" => "Homepage", "LeadershipProfile" => "Leadership",
    "HistoryMilestone" => "History", "CommunityInitiative" => "Community", "CuratedEvent" => "Event",
    "Branch" => "Island", "Brand" => "Brand", "Promotion" => "Promotion", "RewardItem" => "Rewards item"
  }.freeze

  SCOPE_WORDS = {
    "gated_alcohol" => "alcohol brand photos", "current_guam" => "Current Guam",
    "open_corporate" => "Ambros pages", "archival_corporate" => "history pages"
  }.freeze

  # The places the media library screen lists under "Can be used on" and offers as a filter (slice
  # M2): every slot, with the brand slot split by the kind of brand, because its rule depends on it.
  Place = Data.define(:key, :label, :slot, :brand_category)
  LIBRARY_PLACES = SLOTS.values.flat_map do |slot|
    next [ Place.new(key: slot.key, label: slot.label, slot: slot.key, brand_category: nil) ] unless slot.target == :brand

    [
      Place.new(key: "brand_alcohol", label: "Beer, wine and liquor brand pages", slot: slot.key, brand_category: "beer"),
      Place.new(key: "brand_other", label: "Other brand pages", slot: slot.key, brand_category: "other")
    ]
  end.index_by(&:key).freeze

  # The answers that decide a slot rule, and what an unanswered one counts as while staff are still
  # filling in the upload form (nothing is a conflict until it's answered).
  CHECKED_ATTRIBUTES = %w[usage_scope depicts_alcohol_or_tobacco needs_supplier_clearance shows_minors license_status].freeze
  UNANSWERED = {
    "usage_scope" => "open_corporate", "depicts_alcohol_or_tobacco" => false, "needs_supplier_clearance" => false,
    "shows_minors" => false, "license_status" => "licensed"
  }.freeze

  # Slice M-Rights. The spots whose records staff can hide from the public (an `active` switch that
  # every public list reads). In production a photo still waiting for approval may sit on a hidden
  # record there, and the record can't go live until the photo is approved. The homepage and the
  # founder story have no hidden state, so they keep refusing it. Each names the record it hides.
  HOLD_FOR_APPROVAL_SLOTS = {
    "leadership" => "leadership profile", "history" => "history stop", "history_photo" => "history stop",
    "community" => "community program", "event" => "event", "event_21" => "event", "island_hero" => "island",
    "island_crest" => "island", "brand" => "brand", "promotion_hero" => "promotion", "reward_item" => "Rewards item"
  }.freeze
  WAITING_FOR_APPROVAL_MESSAGE =
    "This photo is still waiting for approval from the Owner or a marketing lead, so this can't show on the " \
    "live site yet. Save it hidden for now, and show it once the photo is approved.".freeze

  class UnknownSlot < ArgumentError; end

  class << self
    def fetch(key)
      SLOTS.fetch(key.to_s) { raise UnknownSlot, "That photo spot doesn't exist." }
    end

    def key?(key)
      SLOTS.key?(key.to_s)
    end

    # Option (a): manage on one of the slot's section permissions, for this branch when the slot
    # belongs to an island. Brand and global slots ignore branch_id.
    def manageable?(ability, key, branch_id: nil)
      slot = fetch(key)
      target_branch = slot.target == :branch ? branch_id : nil
      slot.permissions.any? { |permission| ability.can?(permission, :manage, branch_id: target_branch) }
    end

    # Plain reasons this photo can't go in this slot right now, or [] when it can. Every slot also
    # needs a finished photo, and production needs cleared rights, except on a record hidden from
    # the public in a spot that can hold a photo for approval (`hidden:`, slice M-Rights).
    def refusal_reasons(asset, key, brand: nil, mode: PlatformMode.current, hidden: false)
      slot = fetch(key)
      reasons = status_reasons(asset)
      reasons.concat(rule_reasons(asset, slot.rule, brand: brand))
      reasons.concat(approval_reasons(asset, mode: mode)) unless hidden && holds_for_approval?(key)
      reasons.uniq
    end

    # What production still needs before the live site shows this photo: cleared rights and
    # supplier approval, as two separate reasons, so one edit never hides behind the other in the
    # guard's before/after comparison. [] outside production.
    def approval_reasons(asset, mode: PlatformMode.current)
      return [] unless mode.to_s == "production"

      reasons = []
      if MediaAsset::UNSERVEABLE_PRODUCTION_LICENSE_STATUSES.include?(asset.license_status)
        reasons << "its rights aren't cleared for the live site yet"
      end
      reasons << "it's waiting on supplier approval" if asset.needs_supplier_clearance?
      reasons
    end

    def holds_for_approval?(key)
      HOLD_FOR_APPROVAL_SLOTS.key?(key.to_s)
    end

    # Hidden from the public: the record's `active` switch is off (records without one never are).
    def hidden_record?(record)
      record.has_attribute?(:active) && record.active == false
    end

    # The photos eligible for a slot, as SQL, so a picker limit never crowds them out. Same rule
    # as refusal_reasons (the guard spec checks every combination).
    def eligible_scope(key, brand: nil, mode: PlatformMode.current, hidden: false)
      slot = fetch(key)
      relation = MediaAsset.ready
      relation =
        case slot.rule
        when :open_page
          relation.where(usage_scope: OPEN_SCOPES, depicts_alcohol_or_tobacco: false, needs_supplier_clearance: false, shows_minors: false)
        when :open_corporate
          relation.where(usage_scope: OPEN_SCOPES, depicts_alcohol_or_tobacco: false, shows_minors: false)
        when :adult_promo
          relation.where(shows_minors: false)
                  .where("media_assets.depicts_alcohol_or_tobacco = FALSE OR media_assets.usage_scope IN (?)", Promotion::ALCOHOL_IMAGERY_SCOPES)
        when :brand_page
          return MediaAsset.none if brand.nil? || brand.tobacco_listing?

          open_ok = relation.where(usage_scope: OPEN_SCOPES, depicts_alcohol_or_tobacco: false)
          open_ok = open_ok.or(relation.where(usage_scope: MediaAsset::BRAND_PAGE_ALCOHOL_SCOPES)) if brand.alcohol_brand?
          open_ok.where(shows_minors: false)
        end
      if mode.to_s == "production" && !(hidden && holds_for_approval?(key))
        relation = relation.where.not(license_status: MediaAsset::UNSERVEABLE_PRODUCTION_LICENSE_STATUSES)
                           .where(needs_supplier_clearance: false)
      end
      relation
    end

    # The usage scopes a slot can ever accept: what a picker shows staff outside the media library
    # among the photos that don't fit (with their own uploads).
    def relevant_scopes(key)
      case fetch(key).rule
      when :open_page, :open_corporate then OPEN_SCOPES
      when :adult_promo then OPEN_SCOPES + Promotion::ALCOHOL_IMAGERY_SCOPES
      when :brand_page then OPEN_SCOPES + MediaAsset::BRAND_PAGE_ALCOHOL_SCOPES
      end
    end

    def eligible?(asset, key, brand: nil, mode: PlatformMode.current, hidden: false)
      refusal_reasons(asset, key, brand: brand, mode: mode, hidden: hidden).empty?
    end

    # Where a photo is attached, one entry per slot it fills.
    def usages_for(asset)
      return [] unless asset.persisted?

      ATTACHMENTS.flat_map do |attachment|
        model = attachment.model.constantize
        scope = model.where(attachment.column => asset.id)
        scope = scope.includes(:brand_category) if model == Brand
        scope.order(:id).map { |record| usage_for(attachment, record) }
      end
    end

    def used?(asset)
      asset.persisted? && ATTACHMENTS.any? { |a| a.model.constantize.exists?(a.column => asset.id) }
    end

    # Can this person upload into at least one slot (option (a))? Opens the Photos screen for staff
    # outside the media library.
    def uploader?(ability)
      SLOTS.values.any? { |slot| slot.permissions.any? { |permission| ability.can_any?(permission, :manage) } }
    end

    # The slots this person may upload into, for the upload dialog's "Where will this photo go?"
    # question; island slots list the islands they manage. Same answers as #manageable?.
    def upload_options(ability)
      SLOTS.values.filter_map do |slot|
        if slot.target == :branch
          scopes = slot.permissions.map { |permission| ability.scope(permission, :manage) }
          branches = scopes.any?(&:all) ? Branch.all : Branch.where(id: scopes.flat_map(&:branch_ids))
          branches = branches.order(:name).map { |branch| { id: branch.id, name: branch.name } }
          { key: slot.key, label: slot.label, branches: branches } if branches.any?
        elsif slot.permissions.any? { |permission| ability.can?(permission, :manage) }
          { key: slot.key, label: slot.label }
        end
      end
    end

    # "Can be used on" for the library screen: every place, with its plain reasons.
    def library_eligibility(asset)
      LIBRARY_PLACES.values.map do |place|
        reasons = refusal_reasons(asset, place.slot, brand: sample_brand(place))
        { key: place.key, label: place.label, allowed: reasons.empty?, reasons: reasons.map { |r| sentence(r) } }
      end
    end

    # The photos that fit one library place right now, as SQL (the "Can be used on" filter).
    def library_place_scope(key)
      place = LIBRARY_PLACES.fetch(key.to_s)
      eligible_scope(place.slot, brand: sample_brand(place))
    end

    def sentence(reason)
      "#{reason[0].upcase}#{reason[1..]}."
    end

    # Slice M-Q0, "know before you upload": would a photo with these answers be refused by this
    # slot? A pure function of the answers (no photo, no database), built on refusal_reasons so the
    # upload form and the attach rules can never disagree. One entry per question that causes a
    # problem: the question's key in the upload form ("minors", "alcohol", "tobacco", "site",
    # "owner", or nil when no answer can fix it), a plain sentence for staff, and the reasons.
    #
    # Staff answer one question at a time, so some answers may be missing. A problem is reported
    # only when it holds for every possible answer to the questions still open: a missing flag or
    # rights answer counts as the one that refuses least (no, cleared), and a missing usage_scope
    # (the website question, or alcohol on Ambros, not answered yet) is tried with every scope,
    # keeping only the problems every scope has. A brand slot whose brand isn't known yet is
    # checked against a beer, wine or liquor brand, the kind that accepts the most photos.
    def answer_conflicts(key, attributes, brand: nil, mode: PlatformMode.current)
      slot = fetch(key)
      where = slot.rule == :brand_page ? (brand ? "this brand's page" : "brand pages") : slot.phrase
      brand ||= any_brand if slot.rule == :brand_page
      answers = attributes.to_h.stringify_keys.slice(*CHECKED_ATTRIBUTES).reject { |_, value| value.nil? || value == "" }
      scope_known = answers.key?("usage_scope")
      scopes = scope_known ? [ answers["usage_scope"] ] : MediaAsset::USAGE_SCOPES
      checks = scopes.map do |scope|
        asset = MediaAsset.new(UNANSWERED.merge(answers).merge("usage_scope" => scope, "status" => "ready"))
        [ asset, refusal_reasons(asset, key, brand: brand, mode: mode) ]
      end
      always = checks.map { |_, reasons| reasons.map { |r| reason_field(r) }.to_set }.reduce(:&)
      asset, reasons = checks.first
      # Reasons a hidden record would still refuse: the rest only wait for approval (`hold`).
      blocking = holds_for_approval?(key) ? refusal_reasons(asset, key, brand: brand, mode: mode, hidden: true) : reasons
      reasons.select { |r| always.include?(reason_field(r)) }
             .group_by { |r| conflict_question(r, asset, scope_known: scope_known) }
             .map do |question, grouped|
        hold = grouped.none? { |r| blocking.include?(r) }
        message = hold ? hold_message(slot) : conflict_message(slot, where, question, grouped, brand)
        { question: question, message: message, reasons: grouped.map { |r| sentence(r) }, hold: hold }
      end
    end

    # The conflicts that refuse an upload for this slot (`hold` ones only wait for approval).
    def blocking_conflicts(conflicts)
      conflicts.reject { |conflict| conflict[:hold] }
    end

    # Slice M-Rights: a photo that can go on a hidden record until it's approved, said at the question.
    def hold_message(slot)
      "Only the Owner or a marketing lead can approve this photo for the live site. You can still use it, " \
        "but the #{HOLD_FOR_APPROVAL_SLOTS.fetch(slot.key)} stays hidden on the live site until they approve it."
    end

    private

    def any_brand
      Brand.new(brand_category: BrandCategory.new(slug: "beer", name: "Beer"), is_tobacco_corporate_only: false)
    end

    # The field a reason is about (the guard's fragment map); :other for reasons no answer changes.
    def reason_field(reason)
      MediaAsset::GUARD_REASON_FIELDS.find { |fragment, _| reason.include?(fragment) }&.last || :other
    end

    # The upload question that decides a reason. On the Ambros site, "shows alcohol" always makes
    # the photo an alcohol brand photo (gated_alcohol), so a photo in an open scope that shows
    # "alcohol or tobacco" was answered "No" to alcohol and "Yes" to tobacco.
    def conflict_question(reason, asset, scope_known:)
      case reason_field(reason)
      when :usage_scope then asset.usage_scope == "gated_alcohol" ? "alcohol" : "site"
      when :depicts_alcohol_or_tobacco
        scope_known && OPEN_SCOPES.include?(asset.usage_scope) ? "tobacco" : "alcohol"
      when :shows_minors then "minors"
      when :needs_supplier_clearance, :license_status then "owner"
      end
    end

    def conflict_message(slot, where, question, reasons, brand)
      case question
      when "minors" then "Photos for #{where} can't show anyone who might be under 21."
      when "site" then "Photos for #{where} must be for the Ambros website, not Current Guam."
      when "alcohol" then alcohol_conflict_message(slot, where, brand)
      when "tobacco" then "Photos for #{where} can't show tobacco or vaping."
      when "owner" then owner_conflict_message(where, reasons)
      else "#{reasons.map { |r| sentence(r) }.join(' ')} No answer changes that."
      end
    end

    def alcohol_conflict_message(slot, where, brand)
      return "Photos for #{where} can't show alcohol or tobacco." unless slot.rule == :brand_page

      if brand&.alcohol_brand?
        "Photos for #{where} can show alcohol only when they're for the Ambros website."
      else
        "Photos for #{where} can't show alcohol or tobacco, because it isn't a beer, wine or liquor brand."
      end
    end

    def owner_conflict_message(where, reasons)
      messages = []
      if reasons.any? { |r| r.include?("rights aren't cleared") }
        messages << "On the live site, photos for #{where} need their rights cleared first. " \
                    "Only the Owner or a marketing lead can do that."
      end
      if reasons.any? { |r| r.include?("supplier approval") }
        messages << "Photos for #{where} can't be supplier photos that are still waiting on the supplier's approval."
      end
      messages.join(" ")
    end

    # An unsaved brand of the place's kind: the brand rule only reads its category.
    def sample_brand(place)
      return nil if place.brand_category.nil?

      Brand.new(brand_category: BrandCategory.new(slug: place.brand_category, name: place.label))
    end

    def usage_for(attachment, record)
      slot = attachment.slot.respond_to?(:call) ? attachment.slot.call(record) : attachment.slot
      name = attachment.record_label && record.public_send(attachment.record_label).to_s.strip.presence
      words = RECORD_WORDS.fetch(attachment.model)
      label = name ? "#{words}: #{name} (#{attachment.field_label})" : "#{words}: #{attachment.field_label}"
      Usage.new(slot: slot, label: label, section: attachment.section, record_type: attachment.model,
                record_id: record.id, brand: record.is_a?(Brand) ? record : nil, hidden: hidden_record?(record))
    end

    def status_reasons(asset)
      case asset.status
      when "ready" then []
      when "archived" then [ "it's archived" ]
      when "refused" then [ "its upload was refused" ]
      else [ "it's still processing" ]
      end
    end

    def rule_reasons(asset, rule, brand:)
      case rule
      when :open_page then open_reasons(asset, supplier: true)
      when :open_corporate then open_reasons(asset, supplier: false)
      when :brand_page then brand_reasons(asset, brand)
      when :adult_promo then adult_promo_reasons(asset)
      else raise ArgumentError, "unknown media rule #{rule}"
      end
    end

    def open_reasons(asset, supplier:)
      reasons = []
      reasons << "it's marked for #{scope_words(asset)}, not open pages" unless OPEN_SCOPES.include?(asset.usage_scope)
      reasons << "it shows alcohol or tobacco" if asset.depicts_alcohol_or_tobacco?
      reasons << "it's waiting on supplier approval" if supplier && asset.needs_supplier_clearance?
      reasons << "it may show someone under 21" if asset.shows_minors?
      reasons
    end

    def brand_reasons(asset, brand)
      return [ "tobacco listings never show photos" ] if brand.nil? || brand.tobacco_listing?

      reasons = []
      reasons << "it may show someone under 21" if asset.shows_minors?
      return reasons if brand.alcohol_brand? && MediaAsset::BRAND_PAGE_ALCOHOL_SCOPES.include?(asset.usage_scope)

      reasons << "it's marked for #{scope_words(asset)}, not this brand" unless OPEN_SCOPES.include?(asset.usage_scope)
      reasons << "it shows alcohol or tobacco without being marked as an alcohol brand photo" if asset.depicts_alcohol_or_tobacco?
      reasons
    end

    # Promotions, Rewards items and 21+ events: never minors; alcohol imagery only when the photo
    # is marked as alcohol brand or Current Guam creative (an open photo showing it could be tobacco).
    def adult_promo_reasons(asset)
      reasons = []
      reasons << "it may show someone under 21" if asset.shows_minors?
      if asset.depicts_alcohol_or_tobacco? && !Promotion::ALCOHOL_IMAGERY_SCOPES.include?(asset.usage_scope)
        reasons << "it shows alcohol or tobacco without being marked as alcohol brand or Current Guam creative"
      end
      reasons
    end

    def scope_words(asset)
      SCOPE_WORDS.fetch(asset.usage_scope, "another site")
    end
  end
end
