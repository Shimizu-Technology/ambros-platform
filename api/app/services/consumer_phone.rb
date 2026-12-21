module ConsumerPhone
  E164_FORMAT = /\A\+[1-9]\d{7,14}\z/
  # Reserved fictional NANP demo range: exchange 555 with line numbers 0100 to 0199 (555-01xx).
  RESERVED_DEMO_FORMAT = /\A\+1\d{3}555(01\d{2})\z/

  module_function

  # Returns an E.164 string or nil. A bare 10-digit number is treated as NANP (+1).
  def normalize(raw)
    return nil unless raw.is_a?(String) || raw.is_a?(Integer)

    text = raw.to_s.strip
    return nil if text.empty? || text.length > 32
    return nil unless text.match?(/\A\+?[\d\s().-]+\z/)

    digits = text.delete("^0-9")
    candidate =
      if text.start_with?("+")
        "+#{digits}"
      elsif digits.length == 10
        "+1#{digits}"
      elsif digits.length == 11 && digits.start_with?("1")
        "+#{digits}"
      end

    candidate if candidate&.match?(E164_FORMAT)
  end

  # Phone sign-in only serves the countries Current Guam's members text from: +1 (the North American
  # plan, Guam is +1 671) unless OTP_PHONE_COUNTRY_CODES lists others. Each entry is a calling-code
  # prefix without the plus ("1", or narrower like "1671 1670"); entries that aren't 1 to 6 digits are
  # ignored, and a list with none left means the default.
  DEFAULT_COUNTRY_CODES = %w[1].freeze

  def allowed_country_codes(env: ENV)
    codes = env["OTP_PHONE_COUNTRY_CODES"].to_s.split(/[\s,]+/).map { |c| c.delete_prefix("+") }.grep(/\A\d{1,6}\z/).uniq
    codes.empty? ? DEFAULT_COUNTRY_CODES : codes
  end

  def country_allowed?(phone_e164, env: ENV)
    allowed_country_codes(env: env).any? { |code| phone_e164.to_s.start_with?("+#{code}") }
  end

  def reserved_demo_number?(phone_e164)
    RESERVED_DEMO_FORMAT.match?(phone_e164.to_s)
  end

  # Only the last four digits ever leave the server for display or for the sandbox email.
  def last_four(phone_e164)
    phone_e164.to_s[-4..]
  end

  # Keyed HMAC of a normalized phone, for per-number throttles that must not store the number.
  def digest(phone_e164)
    OpenSSL::HMAC.hexdigest(
      "SHA256",
      Rails.application.key_generator.generate_key("ambros-platform/consumer-phone-digest/v1", 32),
      phone_e164.to_s
    )
  end

  def masked(phone_e164)
    return nil if phone_e164.blank?

    "•••-•••-#{last_four(phone_e164)}"
  end
end
