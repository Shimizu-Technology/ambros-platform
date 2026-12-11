module Api
  module V1
    module Public
      class HistoryMilestonesController < ApplicationController
        def index
          milestones = HistoryMilestone.active_ordered

          render json: {
            history_milestones: milestones.map { |milestone| serialize_public_milestone(milestone) }
          }
        end

        private

        def serialize_public_milestone(milestone)
          {
            id: milestone.id,
            year_label: milestone.year_label,
            era_slug: milestone.era_slug,
            stop_location: milestone.stop_location,
            title: milestone.title,
            body: milestone.body,
            sort_order: milestone.sort_order,
            media: milestone.media&.public_payload(for_open_corporate: true),
            # Small milestone photo: open-page rule, re-checked on every request.
            photo: milestone.public_photo_media,
            facts: milestone.facts,
            # Where the stop lights up on the map (nil: not on the map) and its big number (nil:
            # the year), both chosen by staff (slice W3).
            map_stop: milestone.map_stop,
            big_number: milestone.big_number,
            big_number_caption: milestone.big_number_caption
          }
        end
      end
    end
  end
end
