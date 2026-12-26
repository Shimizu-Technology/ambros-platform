module Api
  module V1
    module Public
      class SiteSettingsController < ApplicationController
        HOME_BRANDS = %w[budweiser bacardi fiji-water huggies ziploc].freeze

        def show
          setting = SiteSetting.current

          render json: {
            site_settings: serialize_public_site_settings(setting)
          }
        end

        private

        def home_brand_names
          Brand.publicly_visible.non_tobacco.in_order_of(:slug, HOME_BRANDS).pluck(:name)
        end

        def ambros_support(setting)
          contact = setting.member_support
          return contact unless contact[:email] == MemberSupportContact::DEFAULT_EMAIL

          contact.merge(email: nil, phone: contact[:phone] || SiteSetting.public_headquarters&.dig(:phone))
        end

        def serialize_public_site_settings(setting)
          {
            age_gate_copy_version: setting.age_gate_copy_version,
            hero_eyebrow: setting.hero_eyebrow,
            hero_headline: setting.hero_headline,
            hero_subheadline: setting.hero_subheadline,
            hero_then_label: setting.hero_then_label,
            hero_now_label: setting.hero_now_label,
            # Then/now are homepage photos: the same open-page rule as their attach check.
            hero_then_media: setting.hero_then_media&.open_page_payload,
            hero_now_media: setting.hero_now_media&.open_page_payload,
            hero_mosaic: setting.public_hero_mosaic,
            brands_door_media: setting.public_open_page_media(:brands_door_media),
            team_media: setting.public_open_page_media(:team_media),
            # Short visible captions; the full alt text stays on each <img>.
            hero_mosaic_caption: setting.hero_mosaic_caption,
            team_media_caption: setting.team_media_caption,
            # "Then and now" words, the four company cards and the founder story photos (slice W2).
            then_now_heading: setting.then_now_heading,
            then_now_lede: setting.then_now_lede,
            then_caption_title: setting.then_caption_title,
            then_caption_text: setting.then_caption_text,
            now_caption_title: setting.now_caption_title,
            now_caption_text: setting.now_caption_text,
            company_cards: setting.ordered_company_cards,
            founder_media: setting.public_founder_media(:founder_media),
            founder_family_media: setting.public_founder_media(:founder_family_media),
            # Live facts from other records: the HQ address and phone (the Guam island) and how
            # many brands the directory lists.
            headquarters: SiteSetting.public_headquarters,
            brand_count: SiteSetting.public_brand_count,
            home_brand_names: home_brand_names,
            responsible_drinking_notice: setting.responsible_drinking_notice,
            terms_markdown: setting.terms_markdown,
            privacy_markdown: setting.privacy_markdown,
            applicant_privacy_notice: setting.applicant_privacy_notice,
            # LC-18: on the Careers page and every apply page.
            eeo_statement: setting.eeo_statement,
            accommodation_contact: setting.accommodation_contact_line,
            # "Last updated" on the Terms and Privacy pages (the Privacy page also shows the
            # applicant notice).
            terms_updated_at: setting.terms_updated_at&.iso8601,
            privacy_updated_at: setting.privacy_updated_at&.iso8601,
            applicant_privacy_notice_updated_at: setting.applicant_privacy_notice_updated_at&.iso8601,
            footer_greeting: setting.footer_greeting,
            # Only publish a configured address on Ambros. Current has its own legal endpoint.
            member_support: ambros_support(setting),
            updated_at: setting.updated_at.iso8601
          }
        end
      end
    end
  end
end
