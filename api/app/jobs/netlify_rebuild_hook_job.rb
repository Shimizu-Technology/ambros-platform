class NetlifyRebuildHookJob < ApplicationJob
  queue_as :default

  def perform(trigger_token:, trigger_reason: nil)
    NetlifyRebuildHookService.execute_debounced(
      trigger_token: trigger_token,
      reason: trigger_reason
    )
  end
end
