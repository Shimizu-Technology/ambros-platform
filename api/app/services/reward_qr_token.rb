require "openssl"
require "securerandom"

# Opaque QR claim tokens.
#
# A token is 28 Crockford base32 characters from SecureRandom (28 x 5 = 140 bits). Only its
# HMAC-SHA256 under REWARD_QR_HMAC_KEY is stored (reward_qr_codes.code_hmac_hash); the raw token
# exists only in memory while the batch's one-time card PDF is built.
#
# Typed codes are forgiving: case, spaces, tabs, line breaks and hyphens are ignored, and the Crockford look-alikes
# O, I and L read as 0, 1 and 1, so "abcd-efgh-..." and "ABCDEFGH..." are the same code.
module RewardQrToken
  class ConfigurationError < StandardError; end

  ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ".freeze
  LENGTH = 28
  FORMAT = /\A[0-9A-HJKMNP-TV-Z]{#{LENGTH}}\z/
  # Longest raw input worth normalizing (the grouped display form is 34 characters).
  MAX_INPUT_LENGTH = 64
  KEY_ENV = "REWARD_QR_HMAC_KEY".freeze
  PREVIOUS_KEY_ENV = "REWARD_QR_HMAC_PREVIOUS_KEY".freeze
  MIN_KEY_LENGTH = 32
  # Development and test only. PlatformMode.verify! refuses to boot preview or production without a
  # real REWARD_QR_HMAC_KEY, and key refuses this fallback whenever PlatformMode is enforced.
  DEV_TEST_KEY = "ambros-dev-test-reward-qr-hmac-key-0001".freeze

  module_function

  def generate
    Array.new(LENGTH) { ALPHABET[SecureRandom.random_number(ALPHABET.length)] }.join
  end

  # The canonical token, or nil when the input can't be one.
  def normalize(raw)
    return nil unless raw.is_a?(String) && raw.length <= MAX_INPUT_LENGTH

    candidate = raw.upcase.delete("- \t\r\n").tr("OIL", "011")
    FORMAT.match?(candidate) ? candidate : nil
  end

  def digest(token)
    OpenSSL::HMAC.hexdigest("SHA256", key, token)
  end

  # New cards use only the current key. Both generations share one indexed lookup.
  def lookup_digests(token)
    previous = ENV[PREVIOUS_KEY_ENV].to_s.strip
    hashes = [ digest(token) ]
    hashes << OpenSSL::HMAC.hexdigest("SHA256", previous, token) if previous.present?
    hashes.uniq
  end

  # Printed under each QR so a member can type the code: groups of four.
  def display(token)
    token.scan(/.{1,4}/).join("-")
  end

  def key(env: ENV)
    configured = env[KEY_ENV].to_s.strip
    return configured if configured.present?
    raise ConfigurationError, "#{KEY_ENV} is required in preview and production." if PlatformMode.enforced?(env: env)

    DEV_TEST_KEY
  end
end
