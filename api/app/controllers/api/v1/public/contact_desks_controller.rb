module Api
  module V1
    module Public
      # Public "Who to contact for what" directory. Desks are plain text (no images).
      class ContactDesksController < ApplicationController
        def index
          render json: {
            contact_desks: ContactDesk.public_ordered.map(&:public_payload)
          }
        end
      end
    end
  end
end
