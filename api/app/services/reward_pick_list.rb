# "What needs to go to each store" (slice R5): the warehouse's pick list. Stock is one central count
# kept at the Harmon warehouse, while members collect at one of the pickup stores, so before each
# pickup day the warehouse needs to know what to put on the truck for every store.
#
# The one shared query for this answer. The admin "To send to stores" tab reads it, and the daily
# staff digest (slice N1b) is meant to reuse it rather than count pickups its own way.
#
#   RewardPickList.call(from: date, to: date, store_ids: nil)   # nil = every store
#     => [ { store: PickupStore, lines: [ Line, ... ], total:, sent: }, ... ]
#
# Only waiting pickups (status pending_pickup) with a pickup day in from..to are listed, grouped by
# store, then item and size, with one grouped query plus one each for the stores and items. The
# "Sent to store" mark (dispatched_at) is internal only: it never changes the pickup's status, and
# members never see it.
class RewardPickList
  # The longest range one list covers: a month is plenty for planning trucks.
  MAX_DAYS = 31

  # One item and size for one store. `waiting_ids`: the pickups not sent yet; `sent_ids`: sent.
  Line = Data.define(:item, :size, :count, :sent_count, :pickup_dates, :waiting_ids, :sent_ids, :last_sent_at) do
    def waiting_count = count - sent_count
  end

  # Raises ArgumentError for a range that ends before it starts or covers more than MAX_DAYS days,
  # so no caller (the admin tab, the digest) can ask for an unbounded list.
  def self.call(from:, to:, store_ids: nil)
    raise ArgumentError, "to is before from" if to < from
    raise ArgumentError, "at most #{MAX_DAYS} days" if (to - from).to_i >= MAX_DAYS

    new(from: from, to: to, store_ids: store_ids).stores
  end

  # Marks pickups as sent to their store (sent: true) or takes the mark off (sent: false). Only
  # waiting pickups at `store` change; anything else in `ids` (another store's, a collected or
  # cancelled one) is left alone. An already-sent pickup keeps its first sent date. Returns the
  # number of pickups changed.
  def self.mark_sent!(store:, ids:, sent:, staff_user:, at: Time.current)
    scope = RewardRedemption.where(id: ids, pickup_store_id: store.id, kind: "pickup", status: "pending_pickup")
    if sent
      scope.where(dispatched_at: nil).update_all(dispatched_at: at, dispatched_by_id: staff_user&.id)
    else
      scope.where.not(dispatched_at: nil).update_all(dispatched_at: nil, dispatched_by_id: nil)
    end
  end

  def initialize(from:, to:, store_ids: nil)
    @from = from
    @to = to
    @store_ids = store_ids
  end

  def stores
    rows = grouped_rows
    return [] if rows.empty?

    stores = PickupStore.where(id: rows.map(&:first).uniq).index_by(&:id)
    items = RewardItem.includes(:media).where(id: rows.map(&:second).uniq).index_by(&:id)
    publishable = RewardItem.publishable_media_ids(items.values.map(&:media_id))

    rows.group_by(&:first).filter_map do |store_id, store_rows|
      store = stores[store_id]
      next if store.nil?

      lines = store_rows.filter_map { |row| line_for(row, items, publishable) }
      lines.sort_by! { |line| [ line.item[:title].downcase, line.size.to_s ] }
      { store: store, lines: lines, total: lines.sum(&:count), sent: lines.sum(&:sent_count) }
    end.sort_by { |entry| [ entry[:store].sort_order, entry[:store].name, entry[:store].id ] }
  end

  private

  def grouped_rows
    scope = RewardRedemption.where(kind: "pickup", status: "pending_pickup", pickup_date: @from..@to)
    scope = scope.where(pickup_store_id: @store_ids) unless @store_ids.nil?
    scope.group(:pickup_store_id, :reward_item_id, :selected_size).pluck(
      :pickup_store_id, :reward_item_id, :selected_size,
      Arel.sql("COUNT(*)"),
      Arel.sql("COUNT(*) FILTER (WHERE dispatched_at IS NOT NULL)"),
      Arel.sql("ARRAY_AGG(DISTINCT pickup_date ORDER BY pickup_date)"),
      Arel.sql("COALESCE(ARRAY_AGG(id ORDER BY id) FILTER (WHERE dispatched_at IS NULL), '{}')"),
      Arel.sql("COALESCE(ARRAY_AGG(id ORDER BY id) FILTER (WHERE dispatched_at IS NOT NULL), '{}')"),
      Arel.sql("MAX(dispatched_at)")
    )
  end

  def line_for(row, items, publishable)
    _store_id, item_id, size, count, sent_count, dates, waiting_ids, sent_ids, last_sent_at = row
    item = items[item_id]
    return nil if item.nil?

    Line.new(item: item_json(item, publishable), size: size, count: count, sent_count: sent_count,
             pickup_dates: Array(dates).map(&:to_date), waiting_ids: Array(waiting_ids), sent_ids: Array(sent_ids),
             last_sent_at: last_sent_at)
  end

  def item_json(item, publishable)
    { id: item.id, title: item.title, image: RewardShopPayload.staff_photo(item, publishable_media_ids: publishable) }
  end
end
