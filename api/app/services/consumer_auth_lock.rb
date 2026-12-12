require "openssl"

# The one lock every consumer-auth write path takes first.
#
# Lock order (always, on every path: signup, /otp, /otp/verify, refresh, sign-out, DELETE /me):
#   1. pg_advisory_xact_lock on an HMAC of the normalized phone; for an email sign-in, of the
#      address digest; for an account with no phone, of its address digest, or of the account id
#      once it is closed and has neither. Held until the transaction ends. Each path takes exactly
#      one advisory lock, so two paths can never hold them in opposite orders.
#   2. The consumer_accounts row, SELECT ... FOR UPDATE, when one exists.
#   3. Child rows (consumer_phone_guards, consumer_email_guards, consumer_otp_challenges,
#      consumer_sessions, consumer_refresh_tokens), only after 1 and 2.
#
# Because step 1 is keyed on the phone (or address), it also serializes first-time signups for a
# contact that has no account row yet. The key is an HMAC, so pg_locks never shows a number or an
# address. A member with a phone AND a verified email can be reached under either key; the account
# row lock (step 2) is what serializes those two.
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

  # Yields the open account a code sent to this (normalized) address signs in to (locked) or nil,
  # the time, and the ConsumerEmailSignIn::Resolution it came from (ambiguous? when the address is
  # verified on several phone accounts and so signs in to none).
  #
  # Another account can change what the address resolves to between the read and the row lock (a
  # phone member confirming it takes that member's own lock, not this one). So after locking, the
  # address is resolved again; only an answer that held across the lock is yielded, and the
  # account and the resolution always come from that same answer (Neon r2 SF-2). If it keeps
  # moving, the request is refused as a retryable conflict rather than acting on a stale answer.
  RESOLVE_ATTEMPTS = 3

  def for_email(email, now: nil)
    raise ArgumentError, "email is required" if email.blank?

    ActiveRecord::Base.transaction do
      acquire!("email", ConsumerEmail.digest(email))
      account, resolution = stable_email_resolution!(email)
      yield account, now || Time.current, resolution
    end
  end

  # [locked account or nil, Resolution], from a resolution that was the same after the lock.
  def stable_email_resolution!(email)
    resolution = ConsumerEmailSignIn.resolve(email)
    RESOLVE_ATTEMPTS.times do
      account = resolution.account_id && ConsumerAccount.lock.find_by(id: resolution.account_id)
      after = ConsumerEmailSignIn.resolve(email)
      return [ account, resolution ] if after == resolution && (resolution.account_id.nil? || account)

      resolution = after
    end
    raise ConsumerAuthError.new(:signup_conflict)
  end

  # Yields the freshly locked account row (nil if it was deleted) and the time. Keyed on the phone
  # while the account still has one, so it contends with for_phone on the same number; an
  # email-only account is keyed on its address, so it contends with for_email.
  def for_account(account, now: nil)
    ActiveRecord::Base.transaction do
      if account.phone_e164.present?
        acquire!("phone", account.phone_e164)
      elsif account.email_digest.present?
        acquire!("email", account.email_digest)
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
