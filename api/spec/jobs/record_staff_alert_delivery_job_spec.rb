require "rails_helper"

# The database-only follow-up StaffAlertJob hands a sent-but-unrecorded alert to (slice N1a): it
# only ever saves "delivered", retries database errors, never sends, and never marks a failure.
RSpec.describe RecordStaffAlertDeliveryJob do
  include ActiveJob::TestHelper

  let(:delivery) do
    NotificationDelivery.create!(alert_kind: "new_inquiry", subject_type: "Inquiry", subject_id: 1, reference: "INQ-SPEC")
  end
  let(:details) { { recipient_count: 2, sandboxed: false, message_id: "re_sent" } }

  def drain!
    10.times do
      break if enqueued_jobs.empty?

      perform_enqueued_jobs
    end
  end

  before { StaffAlertEmail.custom_sender = ->(_e) { raise "the follow-up job must never send" } }

  it "records the delivery and never calls the email service" do
    expect(StaffAlertEmail).not_to receive(:deliver)
    expect(ResendEmailClient).not_to receive(:post)
    described_class.perform_now(delivery.id, **details)
    expect(delivery.reload).to have_attributes(status: "delivered", recipient_count: 2, provider_message_id: "re_sent")
  end

  it "retries database errors until it can save" do
    failures = 3
    original = NotificationDelivery.instance_method(:mark_delivered!)
    allow_any_instance_of(NotificationDelivery).to receive(:mark_delivered!) do |row, **kwargs|
      if failures.positive?
        failures -= 1
        raise ActiveRecord::StatementTimeout
      end
      original.bind_call(row, **kwargs)
    end
    described_class.perform_later(delivery.id, **details)
    drain!
    expect(delivery.reload.status).to eq("delivered")
  end

  it "gives up quietly after #{described_class::MAX_ATTEMPTS} tries without marking the delivery failed" do
    allow_any_instance_of(NotificationDelivery).to receive(:mark_delivered!).and_raise(ActiveRecord::StatementTimeout)
    allow(Rails.logger).to receive(:error)
    described_class.perform_later(delivery.id, **details)
    drain!
    expect(delivery.reload).to have_attributes(status: "queued", error_code: nil)
    expect(Rails.logger).to have_received(:error).with(a_string_including("delivery=#{delivery.id}", "message_id=re_sent"))
  end

  it "does nothing for a missing or already delivered row" do
    delivery.mark_delivered!(recipient_count: 1, sandboxed: true, message_id: "re_first")
    described_class.perform_now(delivery.id, **details)
    expect(delivery.reload.provider_message_id).to eq("re_first")
    expect { described_class.perform_now(0, **details) }.not_to raise_error
  end
end
