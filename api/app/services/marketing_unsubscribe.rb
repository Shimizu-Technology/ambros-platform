# Slice N2: signed one-click unsubscribe links (CAN-SPAM, RFC 8058; legal-compliance LC-13).
#
# The token carries the member's account id, the channel and the HMAC of the exact phone or email it
# was sent to, encrypted and authenticated (AES-256-GCM) under a subkey of MARKETING_CONSENT_KEY. It
# needs no sign-in and never expires (CAN-SPAM wants a link that keeps working), can't be forged or
# edited to reach another member, channel or address, and shows nothing readable: no account id,
# phone, email or member code.
#
# An unsubscribe opts out that exact address. If the member has since changed it, the old address
# is suppressed and the new one is left alone (its own emails carry their own links).
#
#   GET  /api/v1/public/unsubscribe/:token  a small page with one "Unsubscribe" button (a link
#                                           scanner opening it changes nothing)
#   POST /api/v1/public/unsubscribe/:token  opts out: the page's button, or a mail app's RFC 8058
#                                           one-click (body List-Unsubscribe=One-Click)
#
# N4 builds each marketing email's headers with MarketingUnsubscribe.headers(account, base_url:).
module MarketingUnsubscribe
  PURPOSE = "marketing_unsubscribe".freeze

  module_function

  Target = Data.define(:account, :channel, :contact_hmac)

  # For the account's current phone or email on `channel`.
  def token_for(account, channel)
    channel = channel.to_s
    raise ArgumentError, "unknown channel #{channel.inspect}" unless ConsentEvent::CHANNELS.include?(channel)

    hmac = ConsentEvent.contact_hmac(channel, ConsentRecorder.account_contact(account, channel))
    raise ArgumentError, "account has no #{channel} contact" if hmac.nil?

    encryptor.encrypt_and_sign({ "a" => account.id, "c" => channel, "h" => hmac }, purpose: PURPOSE)
  end

  # The Target of a genuine token, or nil. A closed account still resolves (its contacts are
  # already opted out, so unsubscribing again changes nothing).
  def resolve(token)
    data = encryptor.decrypt_and_verify(token.to_s, purpose: PURPOSE)
    return nil unless data.is_a?(Hash) && ConsentEvent::CHANNELS.include?(data["c"]) && data["h"].to_s.match?(/\A\h{64}\z/)

    id = StaffAbility.strict_id(data["a"])
    account = id && ConsumerAccount.find_by(id: id)
    account && Target.new(account: account, channel: data["c"], contact_hmac: data["h"])
  rescue ActiveSupport::MessageEncryptor::InvalidMessage, ActiveSupport::MessageVerifier::InvalidSignature, ArgumentError
    nil
  end

  # True when the token decrypts and authenticates, without touching the database. Rack::Attack uses
  # it to throttle only bad tokens, so a mail provider's shared IP posting many genuine one-click
  # unsubscribes is never refused.
  def genuine?(token)
    data = encryptor.decrypt_and_verify(token.to_s, purpose: PURPOSE)
    data.is_a?(Hash) && ConsentEvent::CHANNELS.include?(data["c"])
  rescue ActiveSupport::MessageEncryptor::InvalidMessage, ActiveSupport::MessageVerifier::InvalidSignature, ArgumentError
    false
  end

  # token: one already minted for this email (slice N3 keeps one per delivery, so a retry sends the
  # same link); a new one otherwise.
  def url_for(account, channel, base_url:, token: nil)
    raise ArgumentError, "base_url is required" if base_url.blank?

    "#{base_url.to_s.chomp('/')}/api/v1/public/unsubscribe/#{token || token_for(account, channel)}"
  end

  # The List-Unsubscribe pair for a marketing email (RFC 2369 and RFC 8058 one-click).
  def headers(account, base_url:, channel: "email", token: nil)
    {
      "List-Unsubscribe" => "<#{url_for(account, channel, base_url: base_url, token: token)}>",
      "List-Unsubscribe-Post" => "List-Unsubscribe=One-Click"
    }
  end

  # Opts the token's exact contact out, under the member's lock. Returns :unsubscribed, or :already
  # when nothing changed (a second click, or a closed account whose contacts are already out).
  def unsubscribe!(target, now: nil)
    ConsumerAuthLock.for_account(target.account, now: now) do |locked, at|
      next :already if locked.nil?

      cols = ConsentRecorder::COLUMNS.fetch(target.channel)
      flag_was_on = locked[cols[:flag]]
      written = ConsentRecorder.opt_out!(account: locked, channel: target.channel, source: "unsubscribe_link", at: at,
                                         contact_hmac: target.contact_hmac)
      written || (flag_was_on && !locked[cols[:flag]]) ? :unsubscribed : :already
    end
  end

  # Not memoized: the key comes from MARKETING_CONSENT_KEY each time (cheap, and specs can change it).
  def encryptor
    ActiveSupport::MessageEncryptor.new(MarketingConsentKey.subkey(:unsubscribe_token), cipher: "aes-256-gcm",
                                                                                        serializer: JSON, url_safe: true)
  end
end
