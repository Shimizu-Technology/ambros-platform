require "stringio"

module ConsumerRewardsHelper
  # Reserved fictional demo numbers (+1 671 555-01xx). Built at runtime so no literal demo number is
  # committed to this public repository.
  def demo_phone(suffix)
    "+1671555#{format('%04d', 100 + suffix)}"
  end

  # Sets real ENV values for one example; restored by the after hook below. Real values (not
  # stubs) so they combine safely with configure_test_clerk_jwks!.
  def stub_env(values)
    @consumer_env_originals ||= {}
    values.each do |key, value|
      @consumer_env_originals[key] = ENV[key] unless @consumer_env_originals.key?(key)
      value.nil? ? ENV.delete(key) : ENV[key] = value
    end
  end

  def restore_consumer_env!
    (@consumer_env_originals || {}).each do |key, value|
      value.nil? ? ENV.delete(key) : ENV[key] = value
    end
    @consumer_env_originals = nil
  end

  def sandbox_outbox
    @sandbox_outbox ||= []
  end

  def capture_sandbox_otps!
    outbox = sandbox_outbox
    ConsumerOtpDelivery.sandbox_sender = lambda do |envelope|
      outbox << envelope
      { delivered: true }
    end
  end

  def email_outbox
    @email_outbox ||= []
  end

  # Email sign-in codes (ConsumerOtpDelivery.email_sender) land here instead of Resend.
  def capture_email_codes!
    outbox = email_outbox
    ConsumerOtpDelivery.email_sender = lambda do |envelope|
      outbox << envelope
      { delivered: true, status: "delivered" }
    end
  end

  # The code in the newest email sign-in email.
  def last_email_code
    email_outbox.last&.fetch(:text)&.[](/\b(\d{6})\b/, 1)
  end

  # A ticked marketing box carries the current wording version (slice N2) unless a spec sets one.
  def signup_payload(birth_date:, phone: demo_phone(1), **overrides)
    payload = {
      birth_date: birth_date,
      phone: phone,
      exclusion_attested: true,
      guam_residency_attested: true
    }.merge(overrides)
    payload[:sms_consent_text_version] ||= ConsentWording.version("sms_signup") if payload[:sms_marketing_opt_in] == true
    payload[:email_consent_text_version] ||= ConsentWording.version("email") if payload[:email_marketing_opt_in] == true
    payload
  end

  # consent_events is append-only; non-transactional specs clear their rows inside the purge window
  # (a test marker), the way they clear ledger rows.
  def purge_consent_events!(scope = ConsentEvent.all)
    ActiveRecord::Base.transaction do
      created_marker = !PlatformRuntimeMarker.exists? &&
                       PlatformRuntimeMarker.create!(singleton_guard: true, platform_environment: "test")
      ConsentEvent.allow_purge_in_current_transaction!
      scope.delete_all
      created_marker.destroy! if created_marker
    end
  end

  def consumer_row_counts
    {
      accounts: ConsumerAccount.count,
      challenges: ConsumerOtpChallenge.count,
      sessions: ConsumerSession.count,
      refresh_tokens: ConsumerRefreshToken.count,
      phone_guards: ConsumerPhoneGuard.count
    }
  end

  # Captures everything written to Rails.logger (request parameters, SQL, app logs) during the block.
  def capture_rails_log
    io = StringIO.new
    logger = ActiveSupport::Logger.new(io)
    logger.level = Logger::DEBUG
    Rails.logger.broadcast_to(logger)
    yield
    io.string
  ensure
    Rails.logger.stop_broadcasting_to(logger)
  end

  def json_headers(extra = {})
    { "Content-Type" => "application/json", "Accept" => "application/json" }.merge(extra)
  end

  def bearer(token)
    { "Authorization" => "Bearer #{token}" }
  end

  def sign_up_and_verify!(phone: demo_phone(1), birth_date: "1990-06-15", **overrides)
    post "/api/v1/rewards/signup", params: signup_payload(birth_date: birth_date, phone: phone, **overrides).to_json,
                                   headers: json_headers
    expect(response).to have_http_status(:accepted)
    code = response.parsed_body.fetch("sandbox_otp")

    post "/api/v1/rewards/otp/verify", params: { phone: phone, code: code }.to_json, headers: json_headers
    expect(response).to have_http_status(:ok)
    response.parsed_body
  end
end

RSpec.configure do |config|
  config.include ConsumerRewardsHelper
  # OTP delivery is enqueued after commit; run it inline in specs so sends are observable. Specs
  # that need to see the enqueue itself switch this to :test.
  config.before do
    ConsumerOtpDeliveryJob.queue_adapter = :inline
    ConsumerEmailNoticeJob.queue_adapter = :inline
  end
  config.after do
    ConsumerOtpDeliveryJob.queue_adapter = ActiveJob::Base.queue_adapter
    ConsumerEmailNoticeJob.queue_adapter = ActiveJob::Base.queue_adapter
    restore_consumer_env!
  end
end
