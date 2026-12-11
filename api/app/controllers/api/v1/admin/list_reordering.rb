module Api
  module V1
    module Admin
      # Shared request handling for the `reorder` endpoints (admin UX slice 1d). Each endpoint
      # takes `{ ids: [...new order], expected_ids: [...order the admin was showing] }`, answers
      # 409 `list_changed` when someone else changed the list meanwhile, and writes one audit
      # entry named `<resource>.reordered` with the order before and after (ids only, no names).
      module ListReordering
        LIST_CHANGED_MESSAGE =
          "Someone else changed this list at the same time. We reloaded it, so check the order and try again.".freeze

        private

        # Runs the reorder inside one transaction and renders 409/422 itself. Yields the result
        # inside the transaction (for the audit entry) and returns it, or nil after rendering an error.
        # `rebuild_site: false` for a list the prerendered Ambros site doesn't show.
        def perform_reorder(list:, relation:, column:, scope_id: 0, rebuild_site: true)
          ids = ListReorder.parse_ids(params[:ids])
          expected_ids = ListReorder.parse_ids(params[:expected_ids])

          result = nil
          ActiveRecord::Base.transaction do
            result = ListReorder.reorder!(list: list, relation: relation, column: column, ids: ids,
                                          expected_ids: expected_ids, scope_id: scope_id)
            yield result if result.changed?
          end
          NetlifyRebuildHookService.trigger_debounced(reason: relation.model.name) if rebuild_site && result.changed?
          result
        rescue ListReorder::Invalid
          render json: {
            error: "validation_failed",
            code: "invalid_order",
            message: "That new order didn't come through. Reload the page and try again."
          }, status: :unprocessable_content
          nil
        rescue ListReorder::ListChanged
          render json: { error: "conflict", code: "list_changed", message: LIST_CHANGED_MESSAGE }, status: :conflict
          nil
        end

        def record_reorder_audit!(action:, target_type:, target_id:, result:, metadata: {})
          AuditLog.record!(
            actor: current_staff_user,
            action: action,
            target_type: target_type,
            target_id: target_id,
            metadata: metadata.merge(before_ids: result.before_ids, after_ids: result.after_ids,
                                     count: result.after_ids.size),
            request_id: request.request_id
          )
        end
      end
    end
  end
end
