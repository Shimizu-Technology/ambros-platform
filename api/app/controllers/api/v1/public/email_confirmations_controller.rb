module Api
  module V1
    module Public
      # The "Confirm your email" link (slice N3; EmailConfirmation has the token rules). No sign-in.
      #
      #   GET  /api/v1/public/email_confirmation/:token  a plain page with one Confirm button. Opening
      #                                                  it changes nothing, so a mail scanner that
      #                                                  follows the link can't confirm for anyone.
      #   POST /api/v1/public/email_confirmation/:token  sets email_verified_at; a second POST
      #                                                  changes nothing.
      class EmailConfirmationsController < UnsubscribesController
        include RewardsAvailability

        def show
          status, _target = EmailConfirmation.resolve(params[:token])
          return render_refused(status) unless status == :ok

          render_page(:ok, "Confirm your email?", "Tap Confirm so Current Guam Rewards can email you.",
                      form: true, button: "Confirm")
        end

        def create
          case (status = EmailConfirmation.confirm!(params[:token]))
          when :confirmed, :already
            render_page(:ok, "Your email is confirmed", "Thanks. You can close this page.")
          when :email_changed
            render_page(:gone, "This link is for an old email",
                        "Your account has a different email now. Open Preferences in Current Guam Rewards to get a new link.")
          when :inactive
            render_page(:forbidden, "This account can’t confirm an email right now",
                        "Your Current Guam Rewards account is paused or closed. #{MemberSupportContact.phrase} if you think that’s wrong.")
          else
            render_refused(status)
          end
        end

        private

        def render_rewards_closed
          render_page(:service_unavailable, "Rewards isn't open yet", "Please try your confirmation link again later.")
        end

        def render_refused(status)
          if status == :expired
            render_page(:gone, "This link has expired",
                        "Links work for 48 hours. Open Preferences in Current Guam Rewards and tap Send the link again.")
          else
            render_page(:not_found, "This link doesn’t work",
                        "Use the link from your newest email, or open Preferences in Current Guam Rewards to get a new one.")
          end
        end
      end
    end
  end
end
