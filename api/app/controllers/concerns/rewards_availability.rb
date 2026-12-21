module RewardsAvailability
  extend ActiveSupport::Concern

  included do
    before_action :require_open_rewards
  end

  private

  def require_open_rewards
    setting = ENV["CURRENT_REWARDS_API_ENABLED"]
    enabled = PlatformMode.current == "production" ? setting == "true" : setting != "false"
    return if enabled

    response.set_header("Cache-Control", "no-store")
    render_rewards_closed
  end

  def render_rewards_closed
    render json: { error: "rewards_closed", code: "rewards_closed", message: "Rewards isn't open yet." },
           status: :service_unavailable
  end
end
