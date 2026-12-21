module PlatformMode
  class ConfigurationError < StandardError; end
  # Raised by refuse_production! (p2.08): a preview-only data wipe was asked for outside preview,
  # development or test.
  class ProductionRefusalError < StandardError; end

  ALLOWED_MODES = %w[preview production].freeze
  REQUIRED_ENCRYPTION_KEYS = %w[
    ACTIVE_RECORD_ENCRYPTION_PRIMARY_KEY
    ACTIVE_RECORD_ENCRYPTION_DETERMINISTIC_KEY
    ACTIVE_RECORD_ENCRYPTION_KEY_DERIVATION_SALT
  ].freeze
  PERSONAL_EMAIL_DOMAINS = %w[
    gmail.com
    googlemail.com
    yahoo.com
    hotmail.com
    outlook.com
    icloud.com
    me.com
    live.com
    proton.me
    protonmail.com
  ].freeze
  SIMPLE_EMAIL_REGEX = /\A[^@\s]+@[^@\s]+\.[^@\s]+\z/.freeze

  DB_CHECK_SKIP_TASKS = %w[
    db:create
    db:drop
    db:migrate
    db:prepare
    db:reset
    db:schema:load
    db:structure:load
    assets:precompile
    platform:init_marker
  ].freeze

  module_function

  def current(env: ENV)
    env["PLATFORM_MODE"].to_s.strip.presence || Rails.env.to_s
  end

  # Where a preview-only wipe may run: the database purge triggers allow the same three markers.
  WIPE_ALLOWED_ENVIRONMENTS = %w[preview development test].freeze

  # The hard stop for preview-only wipes (the preview PII purge and the purge windows of the
  # append-only ledger and consent tables). Fails closed: BOTH the process mode and the database's
  # own marker must be exactly preview, development or test. Anything else refuses: production, a
  # typo or other spelling ("PRODUCTION", "prod"), or a missing marker. An unset PLATFORM_MODE counts
  # as the Rails environment (see current), so it passes only in development and test.
  def refuse_production!(operation, env: ENV)
    mode = current(env: env)
    marker = PlatformRuntimeMarker.current_environment
    return if WIPE_ALLOWED_ENVIRONMENTS.include?(mode) && WIPE_ALLOWED_ENVIRONMENTS.include?(marker)

    raise ProductionRefusalError,
          "Refusing #{operation}: needs PLATFORM_MODE and platform_runtime_markers each in " \
          "#{WIPE_ALLOWED_ENVIRONMENTS.join('/')} (got PLATFORM_MODE=#{mode.inspect}, " \
          "platform_runtime_markers=#{marker.inspect})."
  end

  def enforced?(env: ENV)
    Rails.env.production? || env["PLATFORM_MODE_ENFORCE"].to_s == "true"
  end

  def skip_db_check_for_rake?
    return false unless defined?(Rake) && Rake.respond_to?(:application)

    tasks = Rake.application.top_level_tasks
    tasks.any? && tasks.all? { |task| DB_CHECK_SKIP_TASKS.include?(task) }
  end

  def verify!(env: ENV, db_environment: :auto, skip_db_check: false)
    mode = env["PLATFORM_MODE"].to_s.strip
    unless ALLOWED_MODES.include?(mode)
      raise ConfigurationError,
            "Invalid or missing PLATFORM_MODE (#{mode.inspect}). Must be 'preview' or 'production'."
    end

    otp_mode = env["OTP_DELIVERY_MODE"].to_s.strip
    email_mode = env["EMAIL_DELIVERY_MODE"].to_s.strip

    case mode
    when "preview"
      verify_preview_delivery!(otp_mode: otp_mode, email_mode: email_mode, env: env)
    when "production"
      verify_production_delivery!(otp_mode: otp_mode, email_mode: email_mode)
    end

    verify_encryption_keys!(env: env)
    verify_reward_qr_hmac_key!(env: env)
    verify_marketing_consent_key!(env: env)

    unless skip_db_check
      verify_database_marker!(expected_mode: mode, db_environment: db_environment)
    end

    mode
  end

  def verify_encryption_keys!(env:)
    missing = REQUIRED_ENCRYPTION_KEYS.select { |key| env[key].to_s.strip.empty? }
    return if missing.empty?

    raise ConfigurationError,
          "Missing required Active Record Encryption env var(s): #{missing.join(', ')}."
  end

  # Rewards QR tokens are stored only as HMACs under this key, so a preview or production boot
  # without a real one (blank, short, or the development fallback) is refused.
  def verify_reward_qr_hmac_key!(env:)
    value = env[RewardQrToken::KEY_ENV].to_s.strip
    if value.empty?
      raise ConfigurationError, "Missing required #{RewardQrToken::KEY_ENV}."
    end
    [ RewardQrToken::KEY_ENV, RewardQrToken::PREVIOUS_KEY_ENV ].each do |name|
      secret = env[name].to_s.strip
      next if secret.empty? || (secret.length >= RewardQrToken::MIN_KEY_LENGTH && secret != RewardQrToken::DEV_TEST_KEY)

      raise ConfigurationError, "#{name} must be a random secret of at least #{RewardQrToken::MIN_KEY_LENGTH} characters."
    end
  end

  # The marketing consent record and unsubscribe links hang off this key (MarketingConsentKey), so a
  # preview or production boot without a real one is refused, like the QR key.
  def verify_marketing_consent_key!(env:)
    value = env[MarketingConsentKey::KEY_ENV].to_s.strip
    raise ConfigurationError, "Missing required #{MarketingConsentKey::KEY_ENV}." if value.empty?
    return unless value.length < MarketingConsentKey::MIN_KEY_LENGTH || value == MarketingConsentKey::DEV_TEST_KEY

    raise ConfigurationError,
          "#{MarketingConsentKey::KEY_ENV} must be a random secret of at least #{MarketingConsentKey::MIN_KEY_LENGTH} characters."
  end

  def verify_preview_delivery!(otp_mode:, email_mode:, env:)
    unless otp_mode == "sandbox"
      raise ConfigurationError,
            "PLATFORM_MODE=preview requires OTP_DELIVERY_MODE=sandbox (got #{otp_mode.inspect})."
    end

    unless email_mode == "sandbox"
      raise ConfigurationError,
            "PLATFORM_MODE=preview requires EMAIL_DELIVERY_MODE=sandbox (got #{email_mode.inspect})."
    end

    sandbox_to = env["EMAIL_SANDBOX_TO"].to_s.strip
    if sandbox_to.empty? || !SIMPLE_EMAIL_REGEX.match?(sandbox_to)
      raise ConfigurationError,
            "PLATFORM_MODE=preview requires a valid EMAIL_SANDBOX_TO address (got #{sandbox_to.inspect})."
    end

    domain = sandbox_to.split("@", 2).last.to_s.downcase
    if PERSONAL_EMAIL_DOMAINS.include?(domain)
      raise ConfigurationError,
            "EMAIL_SANDBOX_TO must not use a personal/consumer email domain (#{domain})."
    end
  end

  def verify_production_delivery!(otp_mode:, email_mode:)
    unless otp_mode == "sms"
      raise ConfigurationError,
            "PLATFORM_MODE=production requires OTP_DELIVERY_MODE=sms (got #{otp_mode.inspect})."
    end

    unless email_mode == "live"
      raise ConfigurationError,
            "PLATFORM_MODE=production requires EMAIL_DELIVERY_MODE=live (got #{email_mode.inspect})."
    end
  end

  def verify_database_marker!(expected_mode:, db_environment:)
    actual_db_env =
      if db_environment == :auto
        fetch_database_marker!
      else
        db_environment.to_s.strip
      end

    if actual_db_env.empty?
      raise ConfigurationError,
            "Missing platform_runtime_markers row in Postgres; cannot verify PLATFORM_MODE=#{expected_mode}."
    end

    return if actual_db_env == expected_mode

    raise ConfigurationError,
          "Database platform_runtime_markers.platform_environment='#{actual_db_env}' " \
          "does not match PLATFORM_MODE='#{expected_mode}'."
  end

  def fetch_database_marker!
    unless ActiveRecord::Base.connection.data_source_exists?("platform_runtime_markers")
      raise ConfigurationError,
            "Table platform_runtime_markers does not exist in Postgres; run migrations and initialize marker."
    end

    PlatformRuntimeMarker.current_environment.to_s.strip
  rescue ActiveRecord::NoDatabaseError, ActiveRecord::ConnectionNotEstablished => e
    raise ConfigurationError, "Database unavailable during PlatformMode verification: #{e.message}"
  end
end
