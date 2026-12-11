# Slice N3: members as the Notify me specs need them. Synthetic addresses only.
module NotifyMeHelper
  # An active 21+ member, opted in to marketing email with the §6.4 words; confirmed unless told not.
  def email_member!(phone, email:, confirmed: true)
    account = create_active_member!(phone)
    ActiveRecord::Base.transaction do
      account.update!(email: email, email_verified_at: confirmed ? Time.current : nil)
      version = ConsentWording.version("email")
      ConsentRecorder.opt_in!(account: account, channel: "email", source: "preferences", version: version,
                              text: ConsentWording.text!("email", version), at: Time.current)
    end
    account.reload
  end

  def notify_interest!(account, target)
    type = target.is_a?(Promotion) ? "promotion" : "reward_item"
    NotifyInterest.create!(consumer_account: account, target_type: type, target_id: target.id)
  end

  # Captures what StaffAlertEmail would hand to Resend.
  def capture_member_emails!
    sent = []
    StaffAlertEmail.custom_sender = lambda do |envelope|
      sent << envelope
      { status: "delivered", id: "re_spec_#{sent.size}" }
    end
    sent
  end

  # Runs the queued member emails the way Solid Queue would.
  def run_member_email_jobs!(kind)
    NotificationDelivery.where(alert_kind: kind, status: "queued").order(:id).each do |delivery|
      StaffAlertJob.perform_now(delivery.id)
    end
  end
end

RSpec.configure do |config|
  config.include NotifyMeHelper
end
