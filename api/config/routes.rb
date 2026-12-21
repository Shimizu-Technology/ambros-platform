Rails.application.routes.draw do
  get "up" => "rails/health#show", as: :rails_health_check
  # D-25: database, job queue and job health; polled at most hourly, since it queries the database.
  # The frequent uptime monitor and Render's health check use the database-free /up. See api/README.md.
  get "up/deep" => "api/v1/health#deep", as: :deep_health_check, format: false

  namespace :api do
    namespace :v1 do
      get :health, to: "health#show"

      namespace :public do
        resource :site_settings, only: %i[show]
        resources :history_milestones, only: %i[index]
        resources :leadership_profiles, only: %i[index]
        resources :contact_desks, only: %i[index]
        resources :community_initiatives, only: %i[index]
        resources :events, only: %i[index show], param: :slug
        # Current Guam "This Week on Guam" (p2.02): curated events only, plus the counted partner link.
        resources :current_events, only: %i[index]
        # Current Guam promotions for the Drop tab (p2.03).
        resources :promotions, only: %i[index show], param: :slug
        # Current Guam Rewards shop (p2.06): items, pickup stores and windows.
        resource :rewards_catalog, only: %i[show], controller: "rewards_catalog"
        # Current Guam Terms, Privacy and prize drawing Official Rules (slice L1).
        resource :current_legal_pages, only: %i[show]
        get "outbound/events/:id", to: "outbound_clicks#show", as: :outbound_event
        # Signed one-click unsubscribe (slice N2): a confirm page, and the RFC 8058 one-click POST.
        get "unsubscribe/:token", to: "unsubscribes#show", as: :unsubscribe, format: false, constraints: { token: %r{[^/]+} }
        post "unsubscribe/:token", to: "unsubscribes#create", format: false, constraints: { token: %r{[^/]+} }
        # The "Confirm your email" link (slice N3): a confirm page, and its button's POST.
        get "email_confirmation/:token", to: "email_confirmations#show", as: :email_confirmation, format: false,
                                         constraints: { token: %r{[^/]+} }
        post "email_confirmation/:token", to: "email_confirmations#create", format: false,
                                          constraints: { token: %r{[^/]+} }
        resources :branches, only: %i[index show], param: :slug
        resources :announcements, only: %i[index]
        resources :brand_categories, only: %i[index]
        resources :brands, only: %i[index show], param: :slug
        resources :inquiries, only: %i[create], format: false
        resources :jobs, only: %i[index show], param: :slug do
          member do
            get :application_pdf, path: "application.pdf"
          end
          resources :applications, only: %i[create], controller: "job_applications", format: false
          resources :upload_tokens, only: %i[create], controller: "job_upload_tokens", format: false
        end
      end

      # Lane 2: Current Guam 21+ Rewards consumers (OTP sessions, never Clerk).
      # format: false: suffixed paths (".json", ".xml", ".foo_bar", percent-encoded) 404 at the
      # router, so nothing can reach a Rewards action under a path the throttles might not match.
      namespace :rewards, format: false do
        post :signup, to: "signups#create"
        post :otp, to: "otp_challenges#create"
        post "otp/verify", to: "otp_verifications#create", as: :otp_verify
        post "token/refresh", to: "tokens#refresh", as: :token_refresh
        delete :session, to: "tokens#destroy"
        get :me, to: "me#show"
        patch :me, to: "me#update"
        delete :me, to: "me#destroy"
        # Slice N3: "Send the link again", and the member's own Notify me list.
        post "me/email_confirmation", to: "me#email_confirmation", as: :me_email_confirmation
        get :notify_interests, to: "notify_interests#index"
        post :notify_interests, to: "notify_interests#create"
        delete "notify_interests/:target_type/:target_id", to: "notify_interests#destroy", as: :notify_interest
        post :claims, to: "claims#create"
        get :history, to: "history#index"
        get :redemptions, to: "redemptions#index"
        post :redemptions, to: "redemptions#create"
        post "redemptions/:confirmation_code/cancel", to: "redemptions#cancel", as: :redemption_cancel
        post "redemptions/:confirmation_code/reschedule", to: "redemptions#reschedule", as: :redemption_reschedule
        get :visit_days, to: "redemptions#visit_days"
        post "wins/:id/pickup", to: "redemptions#book_prize", as: :win_pickup
      end

      # Resend's delivery webhook (slice N4): Svix-signed, no sign-in.
      namespace :webhooks do
        post "resend", to: "resend#create"
        # Members' replies to our SMS number (STOP, HELP, START): a secret token in the URL.
        post "clicksend/inbound", to: "clicksend#inbound"
      end

      namespace :admin do
        get :me, to: "me#show"
        get "me/client_ip", to: "me#client_ip"
        # Slice SI1: the person closed the Overview's welcome card.
        post "me/welcome_seen", to: "me#welcome_seen"
        # The Overview's task counts (slice F0), only the ones this person may see.
        get :overview, to: "overview#show"
        resource :site_settings, only: %i[show update]
        resource :homepage, only: %i[show update], controller: "homepage"
        resources :history_milestones, only: %i[index create update destroy] do
          patch :reorder, on: :collection
        end
        resources :leadership_profiles, only: %i[index create update destroy] do
          patch :reorder, on: :collection
        end
        resources :contact_desks, only: %i[index create update destroy] do
          patch :reorder, on: :collection
        end
        # Media library and uploads (slice M1).
        resources :media_assets, only: %i[index show create update] do
          get :picker, on: :collection
          get :approval_queue, on: :collection
          member do
            post :archive
            get :usages
          end
        end
        resources :media_uploads, only: %i[index create show] do
          post :finalize, on: :member
          post :check, on: :collection
        end
        resources :community_initiatives, only: %i[index create update destroy] do
          patch :reorder, on: :collection
        end
        resources :curated_events, only: %i[index create update destroy]
        # Current Guam curation queue (current.events): polled HåfaPass candidates and click counts.
        resources :event_candidates, only: %i[index] do
          member do
            post :promote
            post :ignore
          end
        end
        resources :outbound_clicks, only: %i[index]
        resources :branches, only: %i[index show update]
        resources :announcements, only: %i[index create update destroy]
        resources :brand_categories, only: %i[index update]
        resources :brands, only: %i[index show create update destroy]
        resources :inquiries, only: %i[index show update] do
          member do
            post :notes, action: :create_note
            post :handoff
          end
        end
        resources :application_form_templates, only: %i[index create update destroy]
        resources :job_postings, only: %i[index create update destroy] do
          member do
            post :duplicate
            get :application_pdf
          end
        end
        resources :paper_job_applications, only: %i[create] do
          collection do
            get :form
            post :upload_tokens
          end
        end
        resources :job_applications, only: %i[index show update] do
          resources :documents, only: [], controller: "job_application_documents" do
            member do
              get :download
            end
          end
        end

        resources :staff_users, only: %i[index create update] do
          member do
            post :resend_invite
            post :deactivate
            post :reactivate
          end
        end

        resources :staff_roles, only: %i[index create update destroy] do
          member do
            post :reset
            get :preview
          end
        end

        # Owner-only staff security switches ("Require two-step sign-in", off by default).
        resource :staff_security_settings, only: %i[show update]

        # Owner-only "Who gets emails" (slice N1a): alert recipients per kind, team and island.
        resources :notification_recipients, only: %i[index create destroy] do
          post :send_test, on: :member
        end

        resources :audit_logs, only: %i[index]

        # Current Guam multi-brand promotions (current.promotions, p2.03).
        resources :promotions, only: %i[index create update destroy]

        # Slice Q6: the batch's one-time card file (download), its note (update) and its last day.
        resources :reward_qr_batches, only: %i[index create update] do
          post :proof, on: :collection
          member do
            post :void
            post :extend_last_day
            post :download
          end
        end

        # Current Guam Rewards shop (p2.06): catalog and stores (current.rewards_catalog),
        # redemption oversight (current.redemptions).
        resources :reward_items, only: %i[index create update destroy] do
          post :restock, on: :member
        end
        resources :pickup_stores, only: %i[index create update destroy]
        # The shop's categories (slice C1-Shop), with the catalog's permission.
        resources :reward_categories, only: %i[index create update destroy] do
          patch :reorder, on: :collection
        end
        resources :reward_redemptions, only: %i[index] do
          get :export, on: :collection, format: false, path: "export.csv"
          member do
            post :cancel
          end
        end
        # The warehouse's "To send to stores" list and its "Sent to store" mark (slice R5).
        # Slice D1: prize drawings (current.redemptions): draw, redraw and call off.
        resources :reward_drawings, only: %i[index] do
          member do
            post :draw
            post :call_off
          end
        end
        post "reward_drawing_winners/:id/redraw", to: "reward_drawings#redraw", as: :reward_drawing_winner_redraw
        # The Rewards report (counts and totals only) and the optional daily points limit.
        get "rewards_report", to: "rewards_report#show"
        post "legacy_reward_batches/:reference/void", to: "legacy_reward_batches#void"
        post "legacy_reward_imports", to: "legacy_reward_imports#create"
        resource :reward_rules, only: %i[show update]
        get "reward_pick_list", to: "reward_pick_list#show"
        post "reward_pick_list/sent", to: "reward_pick_list#sent", as: :reward_pick_list_sent

        # Members (slice M1, current.members): an exact lookup, then that member's page. The id is
        # a short-lived signed token, never the account id.
        # Every member as a spreadsheet (current.member_export, Owner-only by default). Before
        # members/:id, so "export.csv" is never read as a member.
        get "members/export.csv", to: "member_exports#show", as: :members_export, format: false
        post "members/lookup", to: "members#lookup", as: :members_lookup
        get "members/:id", to: "members#show", as: :member, constraints: { id: %r{[^/]+} }, format: false
        get "members/:id/ledger", to: "members#ledger", as: :member_ledger, constraints: { id: %r{[^/]+} }, format: false
        get "members/:id/redemptions", to: "members#redemptions", as: :member_redemptions,
                                       constraints: { id: %r{[^/]+} }, format: false
        # Slice M2: change points, pause, unpause or close (current.member_points / member_accounts).
        %w[adjust_points suspend unsuspend close].each do |member_action|
          post "members/:id/#{member_action}", to: "members##{member_action}", as: :"member_#{member_action}",
                                               constraints: { id: %r{[^/]+} }, format: false
        end

        # Member emails (slice N4): campaigns, approval, sending and imported lists.
        resources :email_campaigns, only: %i[index show create update destroy] do
          collection do
            get :options
            post :preview
            post :segment_preview
          end
          member do
            %i[submit approve send_back schedule unschedule send_now stop test_send].each { |action| post action }
          end
        end
        resources :member_lists, only: %i[index create destroy]

        # The Rewards pickup desk (p2.07, pickup.fulfill, store-scoped).
        get "pickup_desk", to: "pickup_desk#show"
        post "pickup_desk/lookup", to: "pickup_desk#lookup"
        post "pickup_desk/pickups/:id/fulfill", to: "pickup_desk#fulfill", as: :pickup_desk_fulfill
        post "pickup_desk/pickups/:id/no_show", to: "pickup_desk#no_show", as: :pickup_desk_no_show
        get "pickup_desk/visits", to: "pickup_desk#visits"
        post "pickup_desk/pickups/:id/rebook", to: "pickup_desk#rebook", as: :pickup_desk_rebook
      end
    end
  end
end
