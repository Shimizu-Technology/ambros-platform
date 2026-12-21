require "spec_helper"
ENV["RAILS_ENV"] ||= "test"
require_relative "../config/environment"
abort("The Rails environment is running in production mode!") if Rails.env.production?
require "rspec/rails"

Rails.root.glob("spec/support/**/*.rb").sort_by(&:to_s).each { |f| require f }

begin
  ActiveRecord::Migration.maintain_test_schema!
rescue ActiveRecord::PendingMigrationError => e
  abort e.to_s.strip
end

RSpec.configure do |config|
  config.use_transactional_fixtures = true
  config.include FactoryBot::Syntax::Methods
  config.include ClerkJwtHelper
  config.include ActiveSupport::Testing::TimeHelpers
  config.filter_rails_from_backtrace!

  # Constraint specs can leave PostgreSQL waiting for rollback. Never issue cleanup SQL
  # in a shared after hook. Only the hook and import specs need a clean daily budget.
  config.before(:each, :netlify_rebuild) do
    DebounceToken.where(key: NetlifyRebuildHookService::STATE_KEY).delete_all
  end

  config.after do
    ClerkStaffJwtVerifier.custom_jwks_loader = nil
    ClerkStaffJwtVerifier.reset_cache!
    TurnstileVerifier.custom_verifier = nil
    ConsumerOtpDelivery.sandbox_sender = nil
    ConsumerOtpDelivery.email_sender = nil
    ConsumerOtpDelivery.sms_adapter = nil
    SmsTestProvider.reset!
    StaffAlertEmail.custom_sender = nil
    CareersRetentionPurgeJob.attachment_cleanup_hook = nil
    PrivateDocumentStorage.adapter = nil
    CmsBundleStorage.adapter = nil
    CmsMediaUploader.client_factory = nil
    NetlifyRebuildHookService.http_poster = nil
  end
end
