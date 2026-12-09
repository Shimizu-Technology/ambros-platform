require "openssl"

# The one lock every consumer-auth write path takes first.
#
# Lock order (always, on every path: signup, /otp, /otp/verify, refresh, sign-out, DELETE /me):
#   1. pg_advisory_xact_lock on an HMAC of the normalized phone (or of the account id once an
#      account is closed and has no phone). Held until the transaction ends.
#   2. The consumer_accounts row, SELECT ... FOR UPDATE, when one exists.
#   3. Child rows (consumer_phone_guards, consumer_otp_challenges, consumer_sessions,
#      consumer_refresh_tokens), only after 1 and 2.
#
# Because step 1 is keyed on the phone, it also serializes first-time signups for a number that has
# no account row yet. The key is an HMAC, so pg_locks never shows a phone number.
module ConsumerAuthLock
  module_function

  # Both helpers also yield the time to validate against, read AFTER the locks are held (unless a
  # caller pins `now`, as specs do). A request that waited on the lock past an expiry therefore sees
  # the expiry, never the earlier time it arrived at.

  # Yields the open account for this phone (locked) or nil when the number has none, and the time.
  def for_phone(phone_e164, now: nil)
    raise ArgumentError, "phone_e164 is required" if phone_e164.blank?

    ActiveRecord::Base.transaction do
      acquire!("phone", phone_e164)
      account = ConsumerAccount.lock.find_by(phone_e164: phone_e164)
      yield account, now || Time.current
    end
  end

  # Yields the freshly locked account row (nil if it was deleted) and the time. Keyed on the phone
  # while the account still has one, so it contends with for_phone on the same number.
  def for_account(account, now: nil)
    ActiveRecord::Base.transaction do
      if account.phone_e164.present?
        acquire!("phone", account.phone_e164)
      else
        acquire!("account", account.id)
      end
      locked = ConsumerAccount.lock.find_by(id: account.id)
      yield locked, now || Time.current
    end
  end

  def acquire!(namespace, value)
    ActiveRecord::Base.connection.select_value("SELECT pg_advisory_xact_lock(#{Integer(advisory_key(namespace, value))})")
  end

  # Signed 64-bit key from an HMAC of "namespace:value".
  def advisory_key(namespace, value)
    hex = OpenSSL::HMAC.hexdigest("SHA256", key, "#{namespace}:#{value}")[0, 16]
    [ hex ].pack("H*").unpack1("q>")
  end

  def key
    Rails.application.key_generator.generate_key("ambros-platform/consumer-auth-lock/v1", 32)
  end
end
