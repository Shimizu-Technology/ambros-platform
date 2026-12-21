module TriggersNetlifyRebuild
  extend ActiveSupport::Concern

  # apps/ambros/src/lib/prerenderData.ts, plus the target read by heroPrerender.ts.
  # sitemap.ts also fetches slugs, but those lists never enter the page HTML.
  PRERENDERED_SETTINGS = %w[
    hero_eyebrow hero_headline hero_subheadline hero_then_label hero_now_label hero_mosaic_caption
    then_now_heading then_now_lede then_caption_title then_caption_text now_caption_title now_caption_text
    responsible_drinking_notice applicant_privacy_notice eeo_statement footer_greeting
    company_cards hero_mosaic_target_media_id
  ].freeze

  included do
    after_commit :trigger_ambros_netlify_rebuild, on: %i[create update destroy]
  end

  private

  def trigger_ambros_netlify_rebuild
    case self
    when SiteSetting
      return unless destroyed? || previously_new_record? || saved_changes.keys.intersect?(PRERENDERED_SETTINGS)
    when MediaAsset
      return unless prerendered_hero_changed?
    else
      return
    end

    NetlifyRebuildHookService.trigger_debounced(reason: self.class.name)
  end
end
