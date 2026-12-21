require "openssl"

# Slice N2: the one secret behind the marketing consent record, MARKETING_CONSENT_KEY.
#
# consent_events are keyed by an HMAC of the phone or email, and unsubscribe links are encrypted,
# both under subkeys of this secret, never SECRET_KEY_BASE: rotating that would otherwise
# un-suppress every opted-out contact and break every unsubscribe link already sent. The Rewards
# email sign-in digest (ConsumerEmail.digest) lives here for the same reason: rotating
# SECRET_KEY_BASE must not lock email members out. Treat this key as permanent. PlatformMode.verify! refuses to boot preview or production without a real one.
module MarketingConsentKey
  class ConfigurationError < StandardError; end

  KEY_ENV = "MARKETING_CONSENT_KEY".freeze
  MIN_KEY_LENGTH = 32
  # Development and test only (see PlatformMode.verify_marketing_consent_key!).
  DEV_TEST_KEY = "ambros-dev-test-marketing-consent-key-0001".freeze
  # One subkey per use, so a token key can never stand in for a contact digest or the other way.
  PURPOSES = {
    import_report: "ambros-platform/rewards-import/report/v1",
    contact_hmac: "ambros-platform/marketing-consent/contact-hmac/v1",
    unsubscribe_token: "ambros-platform/marketing-consent/unsubscribe-token/v1",
    # Slice N3: the "Confirm your email" link (EmailConfirmation).
    email_confirmation: "ambros-platform/marketing-consent/email-confirmation/v1",
    # Rewards email sign-in: consumer_accounts.email_digest, the email guard key and lock key.
    email_sign_in_digest: "ambros-platform/consumer-email-sign-in-digest/v1"
  }.freeze

  module_function

  def key(env: ENV)
    configured = env[KEY_ENV].to_s.strip
    return configured if configured.present?
    raise ConfigurationError, "#{KEY_ENV} is required in preview and production." if PlatformMode.enforced?(env: env)

    DEV_TEST_KEY
  end

  # A 32-byte subkey for `purpose`: HKDF-SHA256 (RFC 5869) over the secret, with the purpose as `info`.
  def subkey(purpose, env: ENV)
    OpenSSL::KDF.hkdf(key(env: env), salt: "ambros-platform/marketing-consent", info: PURPOSES.fetch(purpose),
                                     length: 32, hash: "SHA256")
  end
end
