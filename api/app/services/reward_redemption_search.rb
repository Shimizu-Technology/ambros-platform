# "Who got what" (slice R5): the admin Pickups list's filters, shared by the list and its CSV export.
#
#   status   one of RewardRedemption::STATUSES (blank = every status)
#   q        an exact confirmation code ("CG-7K3QXM", any case, with or without "CG-")
#   item_id  a reward item id
#   store_id a pickup store id
#   from, to booked on or after / on or before these Guam dates (YYYY-MM-DD)
#   member   an exact member code ("CGR-" + 10 characters); never a phone or email
#
# A filter that can't be read raises Invalid with a plain message (the controller answers 422).
# Rows are newest first, paged by a cursor (the last row's booked time and id), never by offset,
# so a page never repeats or skips a row while new pickups come in. The cursor is signed
# (MessageVerifier) and bound to the staff member and the exact filters it was made for, so it
# can't be forged, shared or reused under other filters (an unsigned or mismatched one is a 422).
class RewardRedemptionSearch
  class Invalid < StandardError
    attr_reader :field

    def initialize(field, message)
      @field = field
      super(message)
    end
  end

  PER_PAGE = 50
  GUAM = RewardRedemption::GUAM_TIMEZONE
  DATE_FORMAT = /\A\d{4}-\d{2}-\d{2}\z/
  MEMBER_FORMAT = /\ACGR-[A-Z0-9]{10}\z/
  CODE_FORMAT = /\A(?:CG-?)?([A-Z0-9]{6})\z/

  CURSOR_PURPOSE = "reward_redemption_cursor".freeze
  STALE_CURSOR = "That page link is out of date. Start again from the first page.".freeze

  attr_reader :filters

  # `staff_id`: who is searching; their cursors only work for them.
  def initialize(params, staff_id:)
    @params = params
    @staff_id = staff_id
    @filters = read_filters
  end

  # Every filter except status (the status chips count across all statuses).
  def base_scope
    scope = RewardRedemption.all
    scope = scope.where(confirmation_code: filters[:code]) if filters[:code]
    scope = scope.where(reward_item_id: filters[:item_id]) if filters[:item_id]
    scope = scope.where(pickup_store_id: filters[:store_id]) if filters[:store_id]
    scope = scope.where(created_at: day_start(filters[:from])..) if filters[:from]
    scope = scope.where(created_at: ...day_start(filters[:to] + 1)) if filters[:to]
    scope = scope.where(consumer_account_id: member_id) if filters[:member]
    scope
  end

  def scope
    filters[:status] ? base_scope.where(status: filters[:status]) : base_scope
  end

  # { "pending_pickup" => 3, "fulfilled" => 10, ... } for every status, zero included.
  def status_counts
    counts = base_scope.group(:status).count
    RewardRedemption::STATUSES.index_with { |status| counts.fetch(status, 0) }
  end

  # One page, newest first, and the cursor for the next page (nil on the last one).
  def page(per: PER_PAGE)
    rows = scope.includes({ reward_item: :media }, :pickup_store, :consumer_account)
                .order(created_at: :desc, id: :desc)
    rows = rows.where("(reward_redemptions.created_at, reward_redemptions.id) < (?, ?)", *cursor) if cursor
    rows = rows.limit(per + 1).to_a
    more = rows.size > per
    rows = rows.first(per)
    [ rows, more ? encode_cursor(rows.last) : nil ]
  end

  # What the export's audit entry keeps: which filters were used, never the member code itself.
  def audit_filters
    {
      status: filters[:status], item_id: filters[:item_id], store_id: filters[:store_id],
      from: filters[:from]&.iso8601, to: filters[:to]&.iso8601,
      by_member_code: filters[:member].present?, by_confirmation_code: filters[:code].present?
    }.compact
  end

  private

  def read_filters
    status = @params[:status].to_s.strip
    if status.present? && !RewardRedemption::STATUSES.include?(status)
      raise Invalid.new(:status, "Pick a status from the list.")
    end

    from = read_date(:from)
    to = read_date(:to)
    raise Invalid.new(:to, "The end date is before the start date.") if from && to && to < from

    {
      status: status.presence,
      code: read_code,
      item_id: read_id(:item_id, "Pick an item from the list."),
      store_id: read_id(:store_id, "Pick a store from the list."),
      from: from,
      to: to,
      member: read_member
    }
  end

  def read_id(key, message)
    raw = @params[key].to_s.strip
    return nil if raw.empty?

    StaffAbility.strict_id(raw) || raise(Invalid.new(key, message))
  end

  def read_date(key)
    raw = @params[key].to_s.strip
    return nil if raw.empty?

    raise Invalid.new(key, "Use a date like 2026-12-31.") unless DATE_FORMAT.match?(raw)

    Date.iso8601(raw)
  rescue Date::Error
    raise Invalid.new(key, "Use a date like 2026-12-31.")
  end

  def read_code
    raw = @params[:q].to_s.upcase.gsub(/\s/, "")
    return nil if raw.empty?

    match = CODE_FORMAT.match(raw)
    raise Invalid.new(:q, "Type the pickup code, like CG-7K3QXM.") unless match

    "CG-#{match[1]}"
  end

  def read_member
    raw = @params[:member].to_s.upcase.gsub(/\s/, "")
    return nil if raw.empty?
    raise Invalid.new(:member, "Type the whole member code, like CGR-AB12CD34EF.") unless MEMBER_FORMAT.match?(raw)

    raw
  end

  # An unknown member code matches nothing (id 0), the same as a member with no orders.
  def member_id
    @member_id ||= ConsumerAccount.where(public_reference: filters[:member]).pick(:id) || 0
  end

  def day_start(date)
    ActiveSupport::TimeZone[GUAM].local(date.year, date.month, date.day)
  end

  def self.verifier
    Rails.application.message_verifier(CURSOR_PURPOSE)
  end

  def cursor
    return @cursor if defined?(@cursor)

    raw = @params[:cursor].to_s
    @cursor = raw.empty? ? nil : verified_cursor(raw)
  end

  # [time, id] from a cursor this staff member got for these same filters; anything else is a 422.
  def verified_cursor(raw)
    data = self.class.verifier.verified(raw, purpose: CURSOR_PURPOSE)
    raise Invalid.new(:cursor, STALE_CURSOR) unless data.is_a?(Hash)
    raise Invalid.new(:cursor, STALE_CURSOR) unless data["staff"] == @staff_id && data["filters"] == filter_digest

    strict = StaffAbility.strict_id(data["id"])
    raise Invalid.new(:cursor, STALE_CURSOR) if strict.nil?

    [ Time.iso8601(data["at"].to_s), strict ]
  rescue ArgumentError, ActiveSupport::MessageVerifier::InvalidSignature
    raise Invalid.new(:cursor, STALE_CURSOR)
  end

  def encode_cursor(row)
    self.class.verifier.generate(
      { "at" => row.created_at.utc.iso8601(6), "id" => row.id, "staff" => @staff_id, "filters" => filter_digest },
      purpose: CURSOR_PURPOSE
    )
  end

  # The filters a cursor belongs to (the member code included, so it never sits in the cursor).
  def filter_digest
    @filter_digest ||= Digest::SHA256.hexdigest(filters.transform_values { |v| v.respond_to?(:iso8601) ? v.iso8601 : v }.to_json)
  end
end
