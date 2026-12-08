module Api
  module V1
    module Public
      class CommunityInitiativesController < ApplicationController
        def index
          initiatives = CommunityInitiative.active_ordered.includes(:media)

          render json: {
            community_initiatives: initiatives.map { |initiative| serialize_initiative(initiative) }
          }
        end

        private

        def serialize_initiative(initiative)
          {
            id: initiative.id,
            slug: initiative.slug,
            title: initiative.title,
            metric_highlight: initiative.metric_highlight,
            body: initiative.body,
            sort_order: initiative.sort_order,
            media: initiative.media&.public_payload(for_open_corporate: true),
            updated_at: initiative.updated_at.iso8601
          }
        end
      end
    end
  end
end
