require "uri"

# A Current Guam Rewards shop item (spec §3 reward_items): merch picked up at a store, or a raffle
# entry. Compliance rules kept in code whatever a role allows:
#   * no tobacco brand, ever (validation here, plus the enforce_reward_item_brand_not_tobacco
#     trigger, which also refuses a brand whose category it can't read);
#   * stock_qty never goes below zero (validation, plus CHECK stock_qty >= 0);
#   * descriptions are plain text, one or two sentences: no HTML (RichTextFields' rule);
#   * production won't show an item until staff confirm it isn't alcohol, an alcohol voucher, or
#     a tobacco or nicotine product (LC-25, checked on staff saves);
#   * prize drawings (kind "raffle" inside the code) carry the demo notice until counsel signs the
#     official rules (AMOE), and
#     PLATFORM_MODE=production refuses raffle entries until the item has both its official rules
#     URL and its free-entry (SASE/AMOE) instructions. Preview and development keep demo entries.
class RewardItem < ApplicationRecord
  include MediaSlotAttachment
  SLUG_FORMAT = /\A[a-z0-9]+(?:-[a-z0-9]+)*\z/
  KINDS = %w[merch raffle].freeze
  KIND_LOCKED_MESSAGE = "can't change once the item is made. Make a new item of the other type instead.".freeze
  RAFFLE_DEMO_NOTICE = Promotion::RAFFLE_DEMO_NOTICE
  ELIGIBILITY_NOTE = Promotion::ELIGIBILITY_NOTE
  MAX_SIZES = 8
  # One or two sentences: the member app prints it inline in the item sheet.
  DESCRIPTION_MAX = 300
  DESCRIPTION_HTML_MESSAGE = "can only be plain words. Take out anything between < and >.".freeze
  PRIZE_ATTESTATION_TEXT = "This prize is not an alcoholic beverage, a voucher for alcohol, " \
                           "or a tobacco or nicotine product.".freeze
  SIZE_FORMAT = /\A[A-Za-z0-9 .\/-]{1,12}\z/
  IMAGE_PATH_FORMAT = %r{\A[a-z0-9][a-z0-9/._-]{0,200}\z}
  RULES_URL_FORMAT = %r{\Ahttps://\S+\z}
  # A staff-set stock ceiling far below the integer column's range, so restoring every pending
  # pickup (+1 each) can never overflow.
  MAX_STAFF_STOCK = 1_000_000
  # No "." or ".." segments and no "//": the path must stay inside the Current Guam media prefix.
  IMAGE_PATH_TRAVERSAL = %r{(\A|/)\.{1,2}(/|\z)|//}

  belongs_to :brand, optional: true
  belongs_to :media, class_name: "MediaAsset", optional: true
  belongs_to :created_by_staff_user, class_name: "StaffUser", optional: true
  belongs_to :updated_by_staff_user, class_name: "StaffUser", optional: true
  # Slice C1-Shop: the shop category (reward_categories, staff-managed). The old `category` string
  # stays one release as a read-only fallback: the reward_items_sync_category trigger (and
  # apply_category_inputs here) always rewrite it from category_id. Assigning the old string still
  # works as a lookup by slug, for seeds and older callers. Checked with a plain message below.
  belongs_to :reward_category, foreign_key: :category_id, inverse_of: :reward_items, optional: true
  has_many :reward_redemptions, dependent: :restrict_with_error
  has_many :reward_drawing_winners, dependent: :restrict_with_error
  belongs_to :drawing_called_off_by_staff_user, class_name: "StaffUser", optional: true
  # "Also show it under": join rows (the database removes them with the item).
  has_many :reward_item_categories, inverse_of: :reward_item
  has_many :also_in_reward_categories, through: :reward_item_categories, source: :reward_category

  # A refused restock: :below_zero (more taken away than is left), :too_high (over the ceiling) or
  # :request_key_reused (a key already used for a different change or by someone else).
  class StockChangeRefused < StandardError
    attr_reader :reason, :stock_qty

    def initialize(reason, stock_qty)
      @reason = reason
      @stock_qty = stock_qty
      super("stock change refused: #{reason}")
    end
  end

  # Fired once a restock holds the row lock (the race specs use it).
  RESTOCK_LOCKED_EVENT = "locked.reward_item_restock".freeze
  # Fired once a staff edit (staff_save!) holds the row lock (the race specs use it).
  STAFF_SAVE_LOCKED_EVENT = "locked.reward_item_staff_save".freeze
  # What a staff edit did: the item, and a refusal (nil when saved) or the fields it changed.
  StaffSave = Data.define(:item, :refusal, :changed)
  # The audit entry a restock writes; it also remembers the restock's request key.
  RESTOCK_AUDIT_ACTION = "reward_item.restocked".freeze
  RESTOCK_REQUEST_KEY_FORMAT = /\A[A-Za-z0-9_-]{8,64}\z/
  # Why staff moved the stock, kept in the restock's audit entry so a take-away never looks like
  # missing stock. "Other" needs a short note.
  RESTOCK_REASONS = {
    "shipment_received" => "Shipment received",
    "damaged" => "Damaged",
    "event_giveaway" => "Event giveaway",
    "count_fix" => "Inventory count fix",
    "other" => "Other"
  }.freeze
  RESTOCK_NOTE_MAX = 200
  # What a restock did. `replayed`: a retry of a request key that already applied (nothing new).
  StockChange = Data.define(:item, :before, :after, :replayed)

  # Set by the admin screen's create and update (not by redemptions, refunds or restocks), so the
  # LC-25 confirmation is asked of staff saves only.
  attr_accessor :staff_edit

  before_validation :normalize_fields

  validates :slug, presence: true, uniqueness: true, format: { with: SLUG_FORMAT }, length: { maximum: 80 }
  validates :title, presence: true, length: { maximum: 120 }
  validates :short_name, presence: true, length: { maximum: 60 }
  # Length and plain text are checked only when the description changes (one rule, one message).
  validate :validate_description_plain_text
  validate :prize_attestation, if: :staff_edit
  validates :kind, inclusion: { in: KINDS }
  validate :validate_category_present
  validates :points_cost, numericality: { only_integer: true, greater_than_or_equal_to: 1, less_than_or_equal_to: 100_000 }
  validates :stock_qty, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validates :per_member_limit, numericality: { only_integer: true, greater_than_or_equal_to: 1 }, allow_nil: true
  validates :position, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validates :image_path, format: { with: IMAGE_PATH_FORMAT }, allow_nil: true
  validate :validate_image_path_segments
  validate :validate_staff_stock_ceiling
  validates :image_alt, length: { maximum: 200 }, allow_nil: true
  validates :official_rules_url, length: { maximum: 500 }, allow_nil: true
  validate :validate_official_rules_url
  validates :sase_amoe_instructions, length: { maximum: 4000 }, allow_nil: true
  validate :validate_kind_category
  validate :kind_fixed_once_created, on: :update
  validate :drawing_needs_draw_date, if: :staff_edit
  validate :validate_also_in
  validate :validate_sizes
  validate :brand_is_not_tobacco
  validate :validate_media
  validate :refuse_sample_in_production
  before_save :mark_also_in_written
  after_save :write_also_in_links

  scope :active, -> { where(active: true) }
  scope :ordered, -> { order(:points_cost, :position, :id) }
  scope :publicly_visible, lambda { |mode: PlatformMode.current|
    rel = active
    rel = rel.where(is_sample: false) if mode.to_s == "production"
    rel
  }

  # Media ids (of `ids`) a Rewards item may show right now: the promotion-hero rule, read live, so
  # an asset whose rights or flags changed after it was attached stops being published.
  def self.publishable_media_ids(ids, mode: PlatformMode.current)
    ids = Array(ids).compact.uniq
    return Set.new if ids.empty?

    Promotion.eligible_hero_media(mode: mode).where(id: ids).pluck(:id).to_set
  end

  def raffle?
    kind == "raffle"
  end

  # Moves stock by `change` (+N or −N) relative to whatever it is when the row lock is held: the
  # same lock RewardRedemptionCreator and RewardRedemptionRefund take, so a restock and a booking
  # queue behind each other and neither overwrites the other. Booked pickups left stock_qty when
  # they were booked, so the floor of zero also keeps every promised pickup. No validations run (a
  # restock changes only the count); CHECK (stock_qty >= 0) backs the floor. Yields the locked
  # item, the stock before and after inside the transaction (the caller audits there, recording
  # `request_key` in the entry), and returns a StockChange.
  #
  # `request_key` makes a retry safe (a lost answer, a double tap): looked up under the row lock in
  # the restock audit entries, a key that already applied returns that restock's result
  # (`replayed`) and changes nothing. The same key for a different change, or from someone else,
  # is refused, and so is the same key with a different reason or note (compared with the note as
  # the audit entry stored it). A refused restock writes no entry, so its retry is simply tried again.
  def self.change_stock!(id, change, staff_user_id: nil, request_key: nil, reason: nil, note: nil)
    transaction do
      item = lock.find(id)
      ActiveSupport::Notifications.instrument(RESTOCK_LOCKED_EVENT, reward_item_id: item.id)
      if request_key && (prior = prior_restock(item.id, request_key))
        meta = prior.metadata_json
        same = meta["change"] == change && prior.actor_staff_user_id == staff_user_id &&
               meta["reason"] == reason && meta["note"] == AuditLog.sanitize_metadata(note)
        raise StockChangeRefused.new(:request_key_reused, item.stock_qty) unless same

        next StockChange.new(item: item, before: meta["stock_before"], after: meta["stock_after"], replayed: true)
      end
      before = item.stock_qty
      after = before + change
      raise StockChangeRefused.new(:below_zero, before) if after.negative?
      raise StockChangeRefused.new(:too_high, before) if change.positive? && after > MAX_STAFF_STOCK

      item.update_columns(stock_qty: after, updated_by_staff_user_id: staff_user_id || item.updated_by_staff_user_id,
                          updated_at: Time.current)
      yield item, before, after if block_given?
      StockChange.new(item: item, before: before, after: after, replayed: false)
    end
  end

  # A staff edit from the item editor (PATCH), under the same row lock a redemption takes, so an
  # absolute stock number never lands on top of a booking it didn't see. Refused, with nothing
  # written, as `refusal`:
  #   * :stale — `expected_updated_at` (the version the form opened) is no longer the item's;
  #   * :kind_locked — a different type: it's chosen once, when the item is made;
  #   * :expected_required — the stock changes and no `expected_updated_at` came with it.
  # Validation errors raise ActiveRecord::RecordInvalid. Yields the saved item and the fields that
  # changed inside the transaction (the caller audits there).
  def self.staff_save!(id, attributes, expected_updated_at:, staff_user: nil)
    refusal = nil
    changed = nil
    item = nil
    transaction do
      item = lock.find(id)
      ActiveSupport::Notifications.instrument(STAFF_SAVE_LOCKED_EVENT, reward_item_id: item.id)
      expected = expected_updated_at.to_s.strip
      if expected.present? && expected != item.updated_at.utc.iso8601(6)
        refusal = :stale
        raise ActiveRecord::Rollback
      end
      item.assign_attributes(attributes)
      refusal = :kind_locked if item.will_save_change_to_kind?
      refusal ||= :expected_required if item.will_save_change_to_stock_qty? && expected.blank?
      raise ActiveRecord::Rollback if refusal

      item.staff_edit = true
      item.updated_by_staff_user = staff_user if staff_user
      item.apply_category_inputs
      changed = item.changed.sort - %w[updated_by_staff_user_id]
      item.save!
      yield item, changed if block_given?
    end
    StaffSave.new(item: item, refusal: refusal, changed: changed)
  end

  # Written to match index_audit_logs_on_restock_request_key (unique, partial), so it's one index
  # probe while the row lock is held.
  def self.prior_restock(item_id, request_key)
    prior_restock_relation(item_id, request_key).take
  end

  def self.prior_restock_relation(item_id, request_key)
    AuditLog.where(action: RESTOCK_AUDIT_ACTION, target_type: "RewardItem", target_id: item_id.to_s)
            .where(Arel.sql("metadata_json ? 'request_key'"))
            .where("metadata_json ->> 'request_key' = ?", request_key)
  end
  private_class_method :prior_restock, :prior_restock_relation

  def merch?
    kind == "merch"
  end

  # The extra categories' ids ("Also show it under"): the ones just assigned, else the saved rows.
  def also_in_ids
    return @also_in_ids unless @also_in_ids.nil?

    reward_item_categories.map(&:reward_category_id)
  end

  def also_in_ids=(ids)
    @also_in_ids = Array(ids).filter_map { |id| ActiveModel::Type::Integer.new.cast(id) }.uniq
  end

  # Resolves what was assigned into category_id, the old category string and the extra categories.
  # Runs before validation, and staff_save! calls it first so the audit sees every changed field.
  # Safe to call twice.
  def apply_category_inputs
    # The old string written on its own (seeds, older callers): look the slug up.
    if will_save_change_to_category? && !will_save_change_to_category_id?
      slug = category.to_s.strip.downcase
      self.reward_category = slug.present? ? RewardCategory.find_by(slug: slug) : nil
    end
    self.reward_category = RewardCategory.system_category if category_id.nil? && raffle?
    self.category = reward_category.slug if reward_category

    # A new main category is never also an extra one: load the saved extras so it's taken out.
    @also_in_ids = also_in_ids if @also_in_ids.nil? && persisted? && will_save_change_to_category_id?
    if @also_in_ids.nil? && will_save_change_to_also_in_categories?
      slugs = Array(also_in_categories).map { |c| c.to_s.strip.downcase }.reject(&:empty?).uniq
      found = RewardCategory.where(slug: slugs).pluck(:slug, :id).to_h
      @unknown_also_in = (slugs - found.keys).any?
      @also_in_ids = slugs.filter_map { |slug| found[slug] }
    end
    return if @also_in_ids.nil?

    @also_in_ids -= [ category_id ]
    extra = RewardCategory.where(id: @also_in_ids).index_by(&:id)
    @unknown_also_in ||= extra.size < @also_in_ids.size
    @also_in_system = extra.values.any?(&:system?)
    self.also_in_categories = @also_in_ids.filter_map { |id| extra[id]&.slug }
  end

  def sizes
    Array(sizes_json)
  end

  def out_of_stock?
    merch? && stock_qty.to_i <= 0
  end

  # Both legal pieces a live raffle needs: the official rules and the free-entry (AMOE) method.
  # A stored link that the member app couldn't open doesn't count: rules must actually be reachable.
  def raffle_rules_ready?
    self.class.openable_rules_url?(official_rules_url) && sase_amoe_instructions.present?
  end

  # https, a host, and a port a browser accepts (1–65535).
  def self.openable_rules_url?(url)
    return false if url.blank? || !RULES_URL_FORMAT.match?(url)

    uri = URI.parse(url)
    uri.is_a?(URI::HTTPS) && uri.host.present? && uri.port.between?(1, 65_535)
  rescue URI::InvalidURIError
    false
  end

  # Entries are open everywhere but production; production needs the rules, the AMOE and a draw
  # date first. A drawing with no draw date would take entries forever, so production never opens
  # one (a staff save now needs the date too; older preview rows keep their demo entries).
  def raffle_entries_open?(mode: PlatformMode.current, at: Time.current)
    return false unless raffle?
    return false if drawing_called_off?
    return false if drawn?
    return false if draw_at && at >= draw_at
    return false if draw_at.nil? && mode.to_s == "production"

    mode.to_s != "production" || raffle_rules_ready?
  end

  def raffle_entries_closed_reason(mode: PlatformMode.current, at: Time.current)
    return nil unless raffle?
    return "called_off" if drawing_called_off?
    # Drawn already, even if the draw date was since moved later.
    return "draw_passed" if drawn? || (draw_at && at >= draw_at)
    return "rules_required" unless raffle_entries_open?(mode: mode, at: at)

    nil
  end

  # Slice D1: called off by staff (RewardDrawingCallOff). Closed for good: no entries, no draw.
  def drawing_called_off?
    drawing_called_off_at.present?
  end

  # Winners were drawn (kept on the item, so it stays drawn if a winner's record is purged).
  def drawn?
    drawing_drawn_at.present?
  end

  # The draw is due: the draw date has come (Guam's clock is the server's; draw_at is a moment).
  def draw_due?(at = Time.current)
    raffle? && draw_at.present? && at >= draw_at
  end

  # The demo notice every raffle carries, except a production raffle whose rules and AMOE are set.
  def raffle_notice(mode: PlatformMode.current)
    return nil unless raffle?
    return nil if mode.to_s == "production" && raffle_rules_ready?

    RAFFLE_DEMO_NOTICE
  end

  private

  def normalize_fields
    self.slug = slug.to_s.strip.downcase.presence
    self.title = title.to_s.strip.presence
    self.short_name = short_name.to_s.strip.presence
    self.description = description.to_s.strip.presence
    self.image_path = image_path.to_s.strip.presence
    self.image_alt = image_alt.to_s.strip.presence
    self.official_rules_url = official_rules_url.to_s.strip.presence
    self.sase_amoe_instructions = sase_amoe_instructions.to_s.strip.presence
    self.sizes_json = Array(sizes_json).map { |s| s.to_s.strip }.reject(&:empty?).uniq if sizes_json.is_a?(Array)
    apply_category_inputs
  end

  def validate_category_present
    errors.add(:category_id, "must be picked: choose a category") if reward_category.nil?
  end

  # Only prize drawings use the system category ("Prize drawings"), and they always do.
  def validate_kind_category
    return unless KINDS.include?(kind) && reward_category
    return if raffle? == reward_category.system?

    errors.add(:category, kind == "raffle" ? "must be Prize drawings for a prize drawing" : "can't be Prize drawings for merch")
  end

  # The type decides how the server treats every redemption (stock and pickup for merch, entries
  # and the draw for a drawing), so it's chosen once, when the item is created.
  def kind_fixed_once_created
    return unless will_save_change_to_kind?

    errors.add(:kind, KIND_LOCKED_MESSAGE)
  end

  # Staff saves only (create and edit), so a redemption, refund or restock on an older drawing
  # saved before this rule never fails. Editing such a drawing asks for the date.
  def drawing_needs_draw_date
    return unless raffle? && draw_at.nil?

    errors.add(:draw_at, "is needed for a prize drawing: pick the day the winners are drawn")
  end

  def validate_also_in
    return if @also_in_ids.nil?

    errors.add(:also_in_categories, "lists a category that doesn't exist any more") if @unknown_also_in
    errors.add(:also_in_categories, "can't include Prize drawings") if @also_in_system
    errors.add(:also_in_categories, "can't be set on a prize drawing") if raffle? && @also_in_ids.any?
  end

  # This save writes the join rows itself (write_also_in_links), so the reward_items_sync_also_in
  # trigger, which copies the previous release's array writes, skips it. Transaction-local, and
  # switched off again once the rows are written.
  def mark_also_in_written
    return if @also_in_ids.nil?

    self.class.connection.execute("SELECT set_config('ambros.also_in_written', 'on', true)")
  end

  # Replaces the item's "Also show it under" rows with what was assigned (only when something was).
  # A category deleted meanwhile makes the insert fail on its foreign key, rolling the save back.
  def write_also_in_links
    return if @also_in_ids.nil?

    wanted = @also_in_ids
    existing = RewardItemCategory.where(reward_item_id: id).pluck(:reward_category_id)
    RewardItemCategory.where(reward_item_id: id, reward_category_id: existing - wanted).delete_all if (existing - wanted).any?
    added = wanted - existing
    RewardItemCategory.insert_all!(added.map { |cid| { reward_item_id: id, reward_category_id: cid } }) if added.any?
    self.class.connection.execute("SELECT set_config('ambros.also_in_written', 'off', true)")
    @also_in_ids = nil
    @unknown_also_in = @also_in_system = nil
    reward_item_categories.reset
    association(:also_in_reward_categories).reset
  end

  def validate_sizes
    unless sizes_json.is_a?(Array)
      errors.add(:sizes_json, "must be a list of sizes")
      return
    end
    errors.add(:sizes_json, "can list at most #{MAX_SIZES} sizes") if sizes.size > MAX_SIZES
    errors.add(:sizes_json, "has an invalid size") unless sizes.all? { |s| s.is_a?(String) && SIZE_FORMAT.match?(s) }
    errors.add(:sizes_json, "can't be set on a prize drawing") if raffle? && sizes.any?
    errors.add(:draw_at, "is only for prize drawings") if draw_at.present? && !raffle?
  end

  # Only a changed description is checked, so text saved before these rules never blocks an
  # unrelated edit (a stock change, say).
  def validate_description_plain_text
    return if description.nil? || !will_save_change_to_description?

    errors.add(:description, DESCRIPTION_HTML_MESSAGE) if RichTextFields.raw_html?(description)
    errors.add(:description, "is too long (#{DESCRIPTION_MAX} characters at most: one or two sentences)") if description.length > DESCRIPTION_MAX
  end

  def prize_attestation
    return if prize_content_attested? || !active? || PlatformMode.current != "production"

    errors.add(:prize_content_attested, :required,
               message: "must be ticked before the item can show in the shop: confirm it isn't alcohol, " \
                        "an alcohol voucher, or a tobacco or nicotine product")
  end

  def brand_is_not_tobacco
    return if brand_id.nil?

    if brand.nil?
      errors.add(:brand_id, "doesn't exist")
    elsif brand.tobacco_listing?
      errors.add(:brand_id, "cannot be a tobacco brand (tobacco is never in the Rewards shop)")
    end
  end

  # An https link with a real host ("https://?" is refused), the same rule as Brand#external_url.
  def validate_official_rules_url
    return if official_rules_url.nil?

    return if self.class.openable_rules_url?(official_rules_url)

    errors.add(:official_rules_url, "must be an https:// link")
  end

  def validate_image_path_segments
    return if image_path.nil? || !IMAGE_PATH_TRAVERSAL.match?(image_path)

    errors.add(:image_path, "can't contain . or .. segments")
  end

  # Only a raise is capped (a booking's -1 is always fine, even above the ceiling after refunds).
  def validate_staff_stock_ceiling
    return unless stock_qty.is_a?(Integer) && stock_qty > MAX_STAFF_STOCK
    return if persisted? && stock_qty_was.is_a?(Integer) && stock_qty <= stock_qty_was

    errors.add(:stock_qty, "can be at most #{MAX_STAFF_STOCK}")
  end

  # Same photo rule as a promotion hero: never minors or tobacco, cleared for production.
  def validate_media
    validate_media_slot(:media_id, slot: "reward_item", attribute: :media_id)
  end

  def refuse_sample_in_production
    return unless is_sample? && active? && PlatformMode.current == "production"

    errors.add(:is_sample, "sample items can't be published in production")
  end
end
