module Api
  module V1
    module Public
      # Current Guam's Terms, Privacy and prize drawing Official Rules (slice L1): the words staff
      # keep on the admin Legal pages screen, each with when it last changed. Just these three and
      # the member support contact (`member_support`: { email, phone, label }, the same as on
      # /public/site_settings), so Current Guam never loads the Ambros homepage settings.
      class CurrentLegalPagesController < ApplicationController
        PAGES = {
          terms: :current_terms_markdown,
          privacy: :current_privacy_markdown,
          official_rules: :current_official_rules_markdown
        }.freeze

        def show
          setting = SiteSetting.current

          # Revalidated on every visit (ETag from the row's last save), so a staff edit is live as
          # soon as it saves: "They're on the website now" stays true.
          response.cache_control[:no_cache] = true
          return unless stale?(setting, public: true)

          render json: {
            legal_pages: PAGES.to_h do |page, field|
              stamp = SiteSetting::LEGAL_TEXT_STAMPS.fetch(field)
              text = page == :terms ? setting.public_current_terms : setting.public_send(field)
              [ page, { markdown: text, updated_at: setting.public_send(stamp)&.iso8601 } ]
            end,
            member_support: setting.member_support
          }
        end
      end
    end
  end
end
