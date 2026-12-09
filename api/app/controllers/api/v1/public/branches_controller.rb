module Api
  module V1
    module Public
      class BranchesController < ApplicationController
        def index
          branches = Branch.active
                           .ordered
                           .includes(:crest_media, :hero_media, :service_markets)
          live_by_branch = Announcement.currently_live
                                       .where.not(branch_id: nil)
                                       .ordered_for_display
                                       .group_by(&:branch_id)

          render json: {
            branches: branches.map { |branch| serialize_public_branch(branch, live_by_branch[branch.id] || []) }
          }
        end

        def show
          branch = Branch.active
                         .includes(:crest_media, :hero_media, :service_markets)
                         .find_by(slug: params[:slug].to_s.strip.downcase)

          if branch.nil?
            render json: {
              error: "not_found",
              code: "branch_not_found",
              message: "We could not find that Oceania branch hub."
            }, status: :not_found
            return
          end

          live_announcements = Announcement.currently_live
                                           .where(branch_id: branch.id)
                                           .ordered_for_display

          render json: {
            branch: serialize_public_branch(branch, live_announcements)
          }
        end

        private

        def serialize_public_branch(branch, live_announcements)
          active_markets = branch.service_markets
                                 .select(&:active?)
                                 .sort_by { |market| [ market.sort_order, market.id ] }

          {
            id: branch.id,
            slug: branch.slug,
            name: branch.name,
            territory_code: branch.territory_code,
            timezone: branch.timezone,
            address: branch.address,
            map_url: branch.map_url,
            phone: branch.phone,
            contact_email: branch.contact_email,
            hours_json: branch.hours_json || {},
            external_consumer_url: branch.external_consumer_url,
            external_consumer_label: branch.external_consumer_label,
            # Crests show on the homepage companies row and follow the heritage road, so they
            # use the strict open-page rule (MediaAsset#open_page_safe?).
            crest_media: branch.crest_media&.open_page_payload,
            hero_media: branch.hero_media&.public_payload(for_open_corporate: true),
            description: branch.description,
            sort_order: branch.sort_order,
            service_markets: active_markets.map { |market| serialize_service_market(market) },
            announcements: live_announcements.map { |announcement| serialize_public_announcement(announcement, branch) }
          }
        end

        def serialize_service_market(market)
          {
            id: market.id,
            slug: market.slug,
            name: market.name,
            region_group: market.region_group,
            description: market.description,
            sort_order: market.sort_order
          }
        end

        def serialize_public_announcement(announcement, branch)
          {
            id: announcement.id,
            title: announcement.title,
            body: announcement.body,
            cta_label: announcement.cta_label,
            cta_url: announcement.cta_url,
            branch_id: announcement.branch_id,
            branch_slug: branch&.slug,
            branch_name: branch&.name,
            timezone: announcement.timezone,
            starts_at: announcement.starts_at.iso8601,
            ends_at: announcement.ends_at&.iso8601
          }
        end
      end
    end
  end
end
