module Api
  module V1
    module Public
      class AnnouncementsController < ApplicationController
        def index
          branch_slug = params[:branch_slug].to_s.strip.downcase.presence
          branch = branch_slug ? Branch.active.find_by(slug: branch_slug) : nil

          announcements = Announcement.currently_live
                                      .includes(:branch)
                                      .for_public_branch(branch&.id)
                                      .ordered_for_display

          render json: {
            announcements: announcements.map { |announcement| serialize_public_announcement(announcement) }
          }
        end

        private

        def serialize_public_announcement(announcement)
          {
            id: announcement.id,
            title: announcement.title,
            body: announcement.body,
            cta_label: announcement.cta_label,
            cta_url: announcement.cta_url,
            branch_id: announcement.branch_id,
            branch_slug: announcement.branch&.slug,
            branch_name: announcement.branch&.name,
            timezone: announcement.timezone,
            starts_at: announcement.starts_at.iso8601,
            ends_at: announcement.ends_at&.iso8601
          }
        end
      end
    end
  end
end
