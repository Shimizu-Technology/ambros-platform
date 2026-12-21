require_relative "boot"
require_relative "solid_queue_settings"
require_relative "../lib/middleware/reward_short_link"
require_relative "../lib/middleware/capability_log_filter"

require "rails"
# Pick the frameworks you want:
require "active_model/railtie"
require "active_job/railtie"
require "active_record/railtie"
# require "active_storage/engine"
require "action_controller/railtie"
require "action_mailer/railtie"
# require "action_mailbox/engine"
# require "action_text/engine"
require "action_view/railtie"
# require "action_cable/engine"
# require "rails/test_unit/railtie"

# Require the gems listed in Gemfile, including any gems
# you've limited to :test, :development, or :production.
Bundler.require(*Rails.groups)

module Api
  class Application < Rails::Application
    # Initialize configuration defaults for originally generated Rails version.
    config.load_defaults 8.1

    # Please, add to the `ignore` list any other `lib` subdirectories that do
    # not contain `.rb` files, or that should not be reloaded or eager loaded.
    # Common ones are `templates`, `generators`, or `middleware`, for example.
    config.autoload_lib(ignore: %w[assets tasks middleware])

    # Configuration for the application, engines, and railties goes here.
    #
    # These settings can be overridden in specific environments using the files
    # in config/environments, which are processed later.
    #
    # config.time_zone = "Central Time (US & Canada)"
    # config.eager_load_paths << Rails.root.join("extras")

    # Only loads a smaller set of middleware suitable for API only apps.
    # Middleware like session, flash, cookies can be added back manually.
    # Skip views, helpers and assets when generating a new resource.
    config.api_only = true
    # The Rewards refresh cookie (RewardsRefreshCookie) is the API's only cookie; API-only apps
    # leave this middleware out by default.
    config.middleware.use ActionDispatch::Cookies
    # GET /s/{code} (Rewards QR short link) answers before Rails::Rack::Logger, so the QR token never
    # appears in the request log. See lib/middleware/reward_short_link.rb.
    config.middleware.insert_before Rails::Rack::Logger, RewardShortLink
    ActionDispatch::Request.prepend(CapabilityLogFilter::RequestPath)
    config.middleware.insert_before Rails::Rack::Logger, CapabilityLogFilter
    config.active_record.schema_format = :sql

    # Durable Active Job backend: Solid Queue, with its tables in the primary Postgres database and
    # its processes running inside Puma (config/puma.rb). Jobs survive restarts and deploys, and
    # config/recurring.yml runs through its scheduler. The test environment uses the :test adapter.
    config.active_job.queue_adapter = :solid_queue
    # Mail sent with deliver_later runs on the general worker's queue (config/queue.yml lists its
    # queues by name, so a mailer queue of its own would never run).
    config.action_mailer.deliver_later_queue_name = :default
    # Let in-flight jobs finish on deploy instead of being released and run again (SOLID_QUEUE_SHUTDOWN_TIMEOUT).
    config.solid_queue.shutdown_timeout = SolidQueueSettings.shutdown_timeout_seconds.seconds

    config.action_dispatch.default_headers.merge!(
      "X-Robots-Tag" => "noindex",
      "Permissions-Policy" => "camera=()"
    )

    if Rails.env.production?
      config.active_record.encryption.primary_key = ENV["ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY"]
      config.active_record.encryption.deterministic_key = ENV["ACTIVE_RECORD_ENCRYPTION_DETERMINISTIC_KEY"]
      config.active_record.encryption.key_derivation_salt = ENV["ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT"]
    else
      config.active_record.encryption.primary_key = ENV.fetch(
        "ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY",
        "ambros-dev-test-primary-key-0001"
      )
      config.active_record.encryption.deterministic_key = ENV.fetch(
        "ACTIVE_RECORD_ENCRYPTION_DETERMINISTIC_KEY",
        "ambros-dev-test-deterministic-01"
      )
      config.active_record.encryption.key_derivation_salt = ENV.fetch(
        "ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT",
        "ambros-dev-test-key-derivation-1"
      )
    end
  end
end
