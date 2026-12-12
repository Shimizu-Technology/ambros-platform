# The optional pickup receipt email (spec user story 20). Sent only when the member gives an email
# (or already has one on the account), through the same Resend path as every other transactional
# email. In preview (or EMAIL_DELIVERY_MODE=sandbox) it is rerouted to the sandbox inbox, exactly
# like the inquiry alerts, and the member's address is never written into the rerouted copy.
#
# The receipt carries the confirmation code, the item and size, the store and window, the 21+ ID
# reminder and "21+ · Enjoy responsibly · Do not forward to anyone under 21". Nothing is stored:
# the address lives only in this call (and, sealed, in the delivery job's arguments).
class RewardReceiptService
  RESPONSIBILITY_LINE = "21+ · Enjoy responsibly · Do not forward to anyone under 21".freeze
  SUBJECT = "Your Current Guam Rewards pickup".freeze

  Result = Data.define(:delivered, :sandbox_rerouted, :status)

  class << self
    attr_accessor :custom_sender

    def deliver(redemption, to:, env: ENV)
      envelope = build_envelope(redemption, to: to, env: env)

      if custom_sender.respond_to?(:call)
        sent = custom_sender.call(envelope)
        status = sent.is_a?(Hash) ? sent[:status].to_s.presence || "delivered" : "delivered"
        return Result.new(delivered: status == "delivered", sandbox_rerouted: envelope[:sandbox_rerouted], status: status)
      end

      api_key = env["RESEND_API_KEY"].to_s.strip
      if api_key.empty?
        Rails.logger.info("[RewardReceiptService] Skipping Resend dispatch (RESEND_API_KEY unset) redemption=#{redemption.id}")
        return Result.new(delivered: false, sandbox_rerouted: envelope[:sandbox_rerouted], status: "skipped_unconfigured")
      end

      response = ResendEmailClient.post(envelope: envelope, api_key: api_key)
      unless response.delivered
        Rails.logger.warn("[RewardReceiptService] Receipt not sent redemption=#{redemption.id} #{response.status}")
      end
      Result.new(delivered: response.delivered, sandbox_rerouted: envelope[:sandbox_rerouted], status: response.status)
    end

    def build_envelope(redemption, to:, env: ENV)
      sandbox = InquiryNotificationService.preview_sandbox_mode?(env: env)
      recipient = sandbox ? InquiryNotificationService.resolve_sandbox_email(env: env) : to.to_s.strip
      {
        # A member's email: from Current Guam, like every other one (MemberEmail.from_address).
        from: MemberEmail.from_address(env: env),
        to: [ recipient ],
        subject: sandbox ? "[PREVIEW SANDBOX] #{SUBJECT}" : SUBJECT,
        text: body_lines(redemption, sandbox: sandbox).join("\n"),
        sandbox_rerouted: sandbox
      }
    end

    def body_lines(redemption, sandbox: false)
      item = redemption.reward_item
      store = redemption.pickup_store
      date = redemption.pickup_date
      lines = []
      lines << "PREVIEW SANDBOX: a member's receipt, rerouted here. It was not sent to the member." << "" if sandbox
      lines << "Your pickup is booked."
      lines << ""
      lines << "Confirmation code: #{redemption.confirmation_code}"
      lines << "Item: #{item.title}#{redemption.selected_size ? " · Size #{redemption.selected_size}" : ''}"
      lines << "Points: #{redemption.points_spent}"
      if store
        lines << "Store: #{store.name}, #{store.village}"
        lines << "Address: #{store.address}" if store.address.present?
      end
      lines << "When: #{date.strftime('%A, %B %-d, %Y')}, #{redemption.window_label} (Guam time)" if date
      lines << ""
      lines << "Bring this code and a valid photo ID showing you're 21 or older. The ID must match your account."
      if redemption.expires_at
        hold_until = redemption.expires_at.in_time_zone(RewardRedemption::GUAM_TIMEZONE).strftime("%A, %B %-d")
        lines << "We hold it until #{hold_until}. If you cancel, or it isn't picked up by then, your points come back."
      end
      lines << ""
      lines << RESPONSIBILITY_LINE
      lines << "Rewards are for Guam residents 21 and older."
      lines
    end
  end
end
