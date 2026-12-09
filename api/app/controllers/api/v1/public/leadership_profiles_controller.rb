module Api
  module V1
    module Public
      # "Leadership today" row. Each photo is re-checked against the open-page rule on every
      # request, so a portrait flagged after it was attached drops out immediately.
      class LeadershipProfilesController < ApplicationController
        def index
          render json: {
            leadership_profiles: LeadershipProfile.active_ordered.map(&:public_payload)
          }
        end
      end
    end
  end
end
