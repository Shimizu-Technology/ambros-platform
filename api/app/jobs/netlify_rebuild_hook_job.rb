class NetlifyRebuildHookJob < ApplicationJob
  queue_as :default

  # Keep the old keyword while jobs from the previous release drain.
  def perform(trigger_token:, trigger_reason: nil)
    NetlifyRebuildHookService.execute_debounced(trigger_token: trigger_token)
  end
end
