require "openssl"

# A Rewards member's email address, the email counterpart of ConsumerPhone. Every path that
# stores, looks up, digests or checks an address goes through canonical, so they can't drift.
module ConsumerEmail
  MAX_LENGTH = 254

  module_function

  # NFKC, trimmed and lowercased, or nil when blank. Nothing else is folded (no Gmail dot or plus
  # rules): the address the code goes to is the address the member typed.
  def canonical(raw)
    text = raw.to_s
    text = text.unicode_normalize(:nfkc) if text.valid_encoding?
    text.strip.downcase.presence
  rescue ArgumentError, Encoding::CompatibilityError
    raw.to_s.strip.downcase.presence
  end

  # The canonical address, or nil when it isn't one.
  def normalize(raw)
    return nil unless raw.is_a?(String)

    email = canonical(raw)
    return nil unless email && email.length <= MAX_LENGTH && ConsumerAccount::EMAIL_FORMAT.match?(email)

    email
  end

  # Keyed HMAC of the canonical address: consumer_accounts.email_digest, the email guard key and the
  # advisory-lock key. Never the address itself. Keyed by the permanent MARKETING_CONSENT_KEY, not
  # SECRET_KEY_BASE, so rotating SECRET_KEY_BASE never changes a digest (MarketingConsentKey).
  def digest(email)
    OpenSSL::HMAC.hexdigest("SHA256", MarketingConsentKey.subkey(:email_sign_in_digest), canonical(email).to_s)
  end
end
