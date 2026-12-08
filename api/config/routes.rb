Rails.application.routes.draw do
  get "up" => "rails/health#show", as: :rails_health_check

  namespace :api do
    namespace :v1 do
      get :health, to: "health#show"

      namespace :admin do
        get :me, to: "me#show"

        resources :staff_users, only: %i[index create update] do
          member do
            post :resend_invite
            post :deactivate
          end
        end

        resources :audit_logs, only: %i[index]
      end
    end
  end
end
