# Staff reorder a list with one request (admin UX slice 1d): the admin sends the whole list in its
# new order (`ids`) plus the order it was showing (`expected_ids`). Inside one transaction this
# takes the list's advisory lock, locks every row (FOR UPDATE), and refuses with ListChanged when
# the stored order is no longer the one the person saw (someone else moved, added or removed an
# item meanwhile). Otherwise it renumbers the rows 10, 20, 30… in one UPDATE.
#
# New items append to the end of their list (`next_position`, under the same lock), so staff never
# type a number to place something.
class ListReorder
  # Two-key advisory locks: (LOCK_NAMESPACE + list key, scope id). Contact desks are ordered per
  # island, so their scope is the branch id; the other lists have one scope (0). Both keys are
  # PostgreSQL int4s, so a scope id outside that range is refused before it reaches SQL.
  LOCK_NAMESPACE = 1_746_118
  LIST_KEYS = {
    leadership_profiles: 1,
    contact_desks: 2,
    history_milestones: 3,
    community_initiatives: 4
  }.freeze
  STEP = 10
  MAX_ITEMS = 500
  INT4_MAX = 2_147_483_647

  class Invalid < StandardError; end
  class ListChanged < StandardError; end

  Result = Struct.new(:before_ids, :after_ids, keyword_init: true) do
    def changed?
      before_ids != after_ids
    end
  end

  class << self
    # Integer ids from request params, or Invalid (not a list, not whole numbers, repeats).
    def parse_ids(raw)
      raise Invalid unless raw.is_a?(Array) && raw.size <= MAX_ITEMS

      ids = raw.map do |value|
        text = value.to_s
        raise Invalid unless text.match?(/\A[1-9]\d{0,17}\z/)

        text.to_i
      end
      raise Invalid unless ids.uniq.size == ids.size

      ids
    end

    def lock_keys(list, scope_id = 0)
      scope = Integer(scope_id)
      raise ArgumentError, "scope id out of range: #{scope}" unless scope.between?(0, INT4_MAX)

      [ LOCK_NAMESPACE + LIST_KEYS.fetch(list), scope ]
    end

    def lock!(list, scope_id = 0)
      key1, key2 = lock_keys(list, scope_id)
      ActiveRecord::Base.connection.execute("SELECT pg_advisory_xact_lock(#{key1}, #{key2})")
    end

    # The position for an item added to the end of `relation`. Call inside a transaction.
    def next_position(list:, relation:, column:, scope_id: 0)
      lock!(list, scope_id)
      (relation.maximum(column) || 0) + STEP
    end

    # Must run inside a transaction. Raises ListChanged when `expected_ids` is not the stored order
    # or `ids` is not the same set of items.
    def reorder!(list:, relation:, column:, ids:, expected_ids:, scope_id: 0)
      lock!(list, scope_id)
      current_ids = relation.reorder(nil).order(column => :asc, id: :asc).lock.pluck(:id)
      raise ListChanged unless expected_ids == current_ids && ids.sort == current_ids.sort

      result = Result.new(before_ids: current_ids, after_ids: ids)
      return result unless result.changed?

      positions = ids.each_with_index.map { |id, index| "WHEN #{Integer(id)} THEN #{(index + 1) * STEP}" }
      relation.unscope(:order).where(id: ids).update_all(
        [ "#{relation.connection.quote_column_name(column)} = CASE id #{positions.join(' ')} END, updated_at = ?", Time.current ]
      )
      result
    end
  end
end
