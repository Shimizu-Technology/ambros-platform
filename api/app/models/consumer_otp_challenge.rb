require "openssl"
require "securerandom"

class ConsumerOtpChallenge < ApplicationRecord
  PURPOSES = %w[signup sign_in].freeze
  # phone: texted (or, in sandbox, emailed to the sandbox inbox); email: emailed to the address.
  CHANNELS = %w[phone email].freeze
  DELIVERY_MODES = %w[sandbox sms email].freeze
  CODE_LENGTH = 6
  TTL = 10.minutes
  # Wrong codes allowed against one challenge. The per-contact lockout lives in ConsumerPhoneGuard
  # and ConsumerEmailGuard.
  MAX_ATTEMPTS = 5

  encrypts :phone_e164, deterministic: true

  # The unverified Join form can contain a new address. Only its own OTP can apply it.
  encrypts :import_signup

  belongs_to :consumer_account

  validates :channel, inclusion: { in: CHANNELS }
  validates :phone_e164, presence: true, if: -> { channel == "phone" }
  validates :email_digest, presence: true, if: -> { channel == "email" }
  validates :purpose, inclusion: { in: PURPOSES }
  validates :delivery_mode, inclusion: { in: DELIVERY_MODES }
  validates :code_hash, :expires_at, presence: true
  validates :attempts, numericality: { greater_than_or_equal_to: 0, less_than_or_equal_to: MAX_ATTEMPTS }

  scope :for_phone, ->(phone_e164) { where(phone_e164: phone_e164) }
  # A code can only be entered for the contact it went to: a texted code never works as an
  # email code, and an email code only for the same address.
  scope :for_contact, lambda { |contact|
    contact.email? ? where(channel: "email", email_digest: ConsumerEmail.digest(contact.value)) : where(channel: "phone")
  }

  def self.generate_code
    SecureRandom.random_number(10**CODE_LENGTH).to_s.rjust(CODE_LENGTH, "0")
  end

  # salt$hmac. The pepper is derived from the per-environment secret_key_base, so a leaked
  # database alone cannot brute-force the 6-digit codes offline.
  def self.digest_code(code, salt: SecureRandom.hex(16))
    "#{salt}$#{OpenSSL::HMAC.hexdigest('SHA256', pepper, "#{salt}:#{code}")}"
  end

  def self.pepper
    Rails.application.key_generator.generate_key("ambros-platform/consumer-otp-code/v1", 32)
  end

  def code_matches?(candidate)
    return false unless candidate.is_a?(String) && candidate.match?(/\A\d{#{CODE_LENGTH}}\z/)

    salt, _digest = code_hash.to_s.split("$", 2)
    return false if salt.blank?

    ActiveSupport::SecurityUtils.secure_compare(self.class.digest_code(candidate, salt: salt), code_hash)
  end

  def expired?(now: Time.current)
    expires_at <= now
  end

  def consumed?
    consumed_at.present?
  end

  def usable?(now: Time.current)
    !consumed? && delivery_failed_at.nil? && !expired?(now: now) && attempts < MAX_ATTEMPTS
  end

  # Makes a code unusable after a failed send. Never touches a code that was already verified.
  def self.mark_delivery_failed!(challenge_id, now: Time.current)
    where(id: challenge_id, verified_at: nil)
      .update_all([ "consumed_at = COALESCE(consumed_at, :now), delivery_failed_at = :now, updated_at = :now", { now: now } ])
  end
end
