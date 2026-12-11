module Api
  module V1
    module Public
      # Signed one-click unsubscribe (slice N2; MarketingUnsubscribe has the token rules). No sign-in.
      #
      #   GET  /api/v1/public/unsubscribe/:token  a plain page with one Unsubscribe button. Opening it
      #                                           changes nothing, so a mail scanner that follows the
      #                                           link can't unsubscribe anyone.
      #   POST /api/v1/public/unsubscribe/:token  opts the member out of that channel (writes an
      #                                           opt_out consent event). The page's button and a mail
      #                                           app's RFC 8058 one-click (List-Unsubscribe=One-Click)
      #                                           both land here; a second POST changes nothing.
      #
      # A forged, edited or unknown token gets the same "This link doesn't work" page.
      class UnsubscribesController < ApplicationController
        CHANNEL_WORDS = { "email" => "Current Guam marketing emails", "sms" => "Current Guam marketing texts" }.freeze

        before_action :security_headers

        def show
          target = MarketingUnsubscribe.resolve(params[:token])
          return render_invalid if target.nil?

          render_page(:ok, "Unsubscribe?", "Stop #{CHANNEL_WORDS.fetch(target.channel)}? Sign-in codes and pickup receipts still come.", form: true)
        end

        def create
          target = MarketingUnsubscribe.resolve(params[:token])
          return render_invalid if target.nil?

          MarketingUnsubscribe.unsubscribe!(target)
          # Slice N4: counts the unsubscribe on the campaign whose email carried this link.
          EmailCampaignRecipient.where(link_token_digest: EmailCampaignRecipient.token_digest(params[:token]), unsubscribed_at: nil)
                                .update_all(unsubscribed_at: Time.current, updated_at: Time.current)
          render_page(:ok, "You’re unsubscribed", "You won’t get #{CHANNEL_WORDS.fetch(target.channel)} any more. You can turn them back on in Current Guam Rewards.")
        end

        private

        # Rack::Attack counts bad tokens per connection ("public_unsubscribe/invalid/ip").
        def render_invalid
          render_page(:not_found, "This link doesn’t work",
                      "Use the unsubscribe link from your most recent email, or turn emails off in Current Guam Rewards.")
        end

        def security_headers
          response.headers["Cache-Control"] = "no-store"
          response.headers["X-Robots-Tag"] = "noindex, nofollow"
          # The token is in the address: never pass it on.
          response.headers["Referrer-Policy"] = "no-referrer"
          response.headers["Content-Security-Policy"] =
            "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
        end

        # Slice N3: EmailConfirmationsController reuses this page with its own button.
        def render_page(status, title, message, form: false, button: "Unsubscribe")
          h = ERB::Util.method(:html_escape)
          button = form ? %(<form method="post" action="#{h.call(request.path)}"><button type="submit">#{h.call(button)}</button></form>) : ""
          render status: status, content_type: "text/html", body: <<~HTML
            <!doctype html>
            <html lang="en">
            <head>
            <meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <meta name="robots" content="noindex, nofollow">
            <title>#{h.call(title)} · Current Guam</title>
            <style>
            body{margin:0;background:#F7F8F8;color:#161616;font:16px/1.5 system-ui,-apple-system,sans-serif}
            main{max-width:420px;margin:48px auto;padding:24px 16px;background:#fff;border-radius:12px}
            h1{font-size:22px;margin:0 0 8px}
            button{min-height:48px;width:100%;margin-top:16px;border:0;border-radius:10px;background:#161616;color:#fff;font:600 16px system-ui,sans-serif;cursor:pointer}
            button:focus-visible{outline:3px solid #27CCC0;outline-offset:2px}
            </style>
            </head>
            <body>
            <main>
            <h1>#{h.call(title)}</h1>
            <p>#{h.call(message)}</p>
            #{button}
            </main>
            </body>
            </html>
          HTML
        end
      end
    end
  end
end
