# Which account a code sent to an email address signs in to. The address on an account is a contact
# first: several accounts may hold the same address, even verified (consent and unsubscribe work per
# address; slices N2/N3). Only a VERIFIED address (a code sent to it was entered, or its confirm
# link was used) makes it a way into an existing account, in this order:
#
# 1. A verified email-only account (no phone): its address is its only sign-in. At most one open
#    email-only account can hold an address (unique index).
# 2. Otherwise, the one open phone account that has verified that address.
# 3. Otherwise, if two or more open phone accounts have verified it, the address is ambiguous: it
#    signs in to none of them, and nothing is picked. The request is answered exactly like any
#    other (no enumeration); ConsumerEmailNoticeJob emails the address to sign in with the phone.
# 4. A pending imported phone member may complete Join at the exact address in the export.
#    A typed address on an ordinary pending phone signup is never eligible.
# 5. Only when nothing verified holds the address: an email-only account still finishing signup
#    (pending, unverified). It can only become active by entering a code sent to the address, and
#    never wins over, or blocks, a verified holder: someone who typed another person's address
#    into Join gains nothing (Neon r2 SF-1). ConsumerAuthRetentionJob removes stale ones.
#
# An unverified address on a phone account never signs in to it, so a mistyped address can't hand
# someone else the account.
module ConsumerEmailSignIn
  Resolution = Data.define(:account_id, :ambiguous_account_ids) do
    def ambiguous? = ambiguous_account_ids.any?
  end

  module_function

  # Reads without locks; ConsumerAuthLock.for_email locks the chosen row and resolves again until
  # the answer is stable.
  def resolve(email)
    rows = ConsumerAccount.open_accounts.where(email_digest: ConsumerEmail.digest(email))
                          .order(:id)
                          .pluck(:id, Arel.sql("phone_e164 IS NULL"), Arel.sql("email_verified_at IS NOT NULL"), :status)
    verified_email_only = rows.find { |_id, no_phone, verified, _status| no_phone && verified }
    return found(verified_email_only.first) if verified_email_only

    verified_phones = rows.select { |_id, no_phone, verified, _status| !no_phone && verified }.map(&:first)
    return found(verified_phones.first) if verified_phones.size == 1
    return Resolution.new(account_id: nil, ambiguous_account_ids: verified_phones) if verified_phones.size > 1

    pending = rows.select { |_id, _no_phone, verified, status| !verified && status == "pending_verification" }
    email_only = pending.filter_map { |id, no_phone,| id if no_phone }
    phones = pending.filter_map { |id, no_phone,| id unless no_phone }
    imported = RewardImportMember.where(consumer_account_id: phones, join_email_digest: ConsumerEmail.digest(email))
                                 .pluck(:consumer_account_id)
    ids = email_only + imported
    return Resolution.new(account_id: nil, ambiguous_account_ids: ids) if ids.many?

    found(ids.first)
  end

  def found(id) = Resolution.new(account_id: id, ambiguous_account_ids: [])
end
