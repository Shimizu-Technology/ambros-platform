module TriggersNetlifyRebuild
  extend ActiveSupport::Concern

  included do
    after_commit :trigger_ambros_netlify_rebuild, on: %i[create update destroy]
  end

  private

  def trigger_ambros_netlify_rebuild
    NetlifyRebuildHookService.trigger_debounced(reason: self.class.name)
  end
end
