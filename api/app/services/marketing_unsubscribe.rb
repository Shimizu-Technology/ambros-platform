# Slice N2: signed one-click unsubscribe links (CAN-SPAM, RFC 8058; legal-compliance LC-13).
#
# The token is the member's account id and the channel, signed with a key only the server has
# (HMAC-SHA256). It needs no sign-in and never expires (CAN-SPAM wants a link that keeps working),
# and it can't be forged or edited to reach another member or the other channel. It carries no
# phone, email or member code.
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

  def token_for(account, channel)
    channel = channel.to_s
    raise ArgumentError, "unknown channel #{channel.inspect}" unless ConsentEvent::CHANNELS.include?(channel)

    verifier.generate({ "a" => account.id, "c" => channel }, purpose: PURPOSE)
  end

  # [account, channel] for a genuine token, or nil. A closed account still resolves (its contact is
  # already opted out, so unsubscribing again changes nothing).
  def resolve(token)
    data = verifier.verified(token.to_s, purpose: PURPOSE)
    return nil unless data.is_a?(Hash) && ConsentEvent::CHANNELS.include?(data["c"])

    id = StaffAbility.strict_id(data["a"])
    account = id && ConsumerAccount.find_by(id: id)
    account && [ account, data["c"] ]
  rescue ActiveSupport::MessageVerifier::InvalidSignature, ArgumentError
    nil
  end

  def url_for(account, channel, base_url:)
    raise ArgumentError, "base_url is required" if base_url.blank?

    "#{base_url.to_s.chomp('/')}/api/v1/public/unsubscribe/#{token_for(account, channel)}"
  end

  # The List-Unsubscribe pair for a marketing email (RFC 2369 and RFC 8058 one-click).
  def headers(account, base_url:, channel: "email")
    {
      "List-Unsubscribe" => "<#{url_for(account, channel, base_url: base_url)}>",
      "List-Unsubscribe-Post" => "List-Unsubscribe=One-Click"
    }
  end

  # Opts the member out of `channel` under their lock. Returns :unsubscribed, or :already when
  # nothing changed (a second click, a closed account, or no contact on file).
  def unsubscribe!(account, channel, now: nil)
    ConsumerAuthLock.for_account(account, now: now) do |locked, at|
      next :already if locked.nil? || ConsentRecorder.account_contact(locked, channel).blank?

      flag_was_on = locked[ConsentRecorder::COLUMNS.fetch(channel)[:flag]]
      written = ConsentRecorder.opt_out!(account: locked, channel: channel, source: "unsubscribe_link", at: at)
      written || flag_was_on ? :unsubscribed : :already
    end
  end

  def verifier
    @verifier ||= ActiveSupport::MessageVerifier.new(
      Rails.application.key_generator.generate_key("ambros-platform/marketing-unsubscribe/v1", 32),
      digest: "SHA256", serializer: JSON, url_safe: true
    )
  end
end
