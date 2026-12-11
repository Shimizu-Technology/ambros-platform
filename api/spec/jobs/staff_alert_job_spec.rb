require "rails_helper"

# Slice N1a: inquiry and application alerts go out from a job with retries, and every alert has a
# notification_deliveries row saying what happened (no message body, no addresses).
RSpec.describe StaffAlertJob do
  include ActiveJob::TestHelper

  let!(:guam) { Branch.create!(slug: "saj-guam", name: "SAJ Guam", territory_code: "GU", timezone: "Pacific/Guam", contact_email: nil) }
  let(:inquiry) do
    Inquiry.create!(kind: "general", branch: guam, contact_name: "Synthetic Buyer", contact_email: "buyer@example.test",
                    message: "Synthetic message")
  end
  let(:calls) { [] }

  before do
    NotificationRecipient.create!(alert_kind: "new_inquiry", email: "desk@ambros.example.test")
    allow(InquiryNotificationService).to receive(:preview_sandbox_mode?).and_return(false)
  end

  def queue!
    NotificationDelivery.queue_for!("new_inquiry", inquiry)
  end

  # Runs the job and each retry it schedules, the way Solid Queue would over the next minutes.
  def drain!
    10.times do
      break if enqueued_jobs.empty?

      perform_enqueued_jobs
    end
  end

  it "records a queued row with only the kind, reference and island, and queues the job with its id" do
    delivery = nil
    expect { delivery = queue! }.to have_enqueued_job(described_class).with(kind_of(Integer))
    expect(delivery).to have_attributes(status: "queued", alert_kind: "new_inquiry", subject_type: "Inquiry",
                                        subject_id: inquiry.id, reference: inquiry.public_reference, branch_id: guam.id)
    expect(NotificationDelivery.column_names).not_to include("body", "text", "to", "email")
  end

  it "marks the row delivered on the first try, sending an idempotency key per delivery" do
    StaffAlertEmail.custom_sender = ->(e) { calls << e[:idempotency_key]; { status: "delivered", id: "re_ok" } }
    delivery = queue!
    drain!
    expect(calls.size).to eq(1)
    expect(calls.first).to match(/\Astaff-alert-#{PlatformMode.current}-#{delivery.id}-\h{12}\z/)

    expect(delivery.reload).to have_attributes(status: "delivered", attempts: 1, recipient_count: 1,
                                               provider_message_id: "re_ok", error_code: nil)
    expect(calls.size).to eq(1)
  end

  it "retries while the email service is down, then succeeds" do
    StaffAlertEmail.custom_sender = lambda do |_e|
      calls << 1
      calls.size < 3 ? { status: "rejected_http_503" } : { status: "delivered" }
    end
    delivery = queue!
    drain!

    expect(delivery.reload).to have_attributes(status: "delivered", attempts: 3, error_code: nil)
  end

  it "gives up after #{described_class::MAX_ATTEMPTS} tries and records the failure" do
    StaffAlertEmail.custom_sender = ->(_e) { calls << 1; { status: "network_error" } }
    delivery = queue!
    drain!

    expect(calls.size).to eq(described_class::MAX_ATTEMPTS)
    expect(delivery.reload).to have_attributes(status: "failed", attempts: described_class::MAX_ATTEMPTS,
                                               error_code: "provider_unavailable", last_error: "network_error")
    expect(NotificationDelivery.needing_attention).to include(delivery)
  end

  it "fails at once, without retrying, when nobody is set up to get it" do
    NotificationRecipient.delete_all
    StaffAlertEmail.custom_sender = ->(_e) { calls << 1; { status: "delivered" } }
    delivery = queue!
    drain!

    expect(calls).to be_empty
    expect(delivery.reload).to have_attributes(status: "failed", attempts: 1, error_code: "no_recipient")
  end

  it "retries an unexpected error, recording only its class name" do
    allow(StaffAlertEmail).to receive(:deliver).and_raise(ArgumentError, "secret@example.test leaked")
    delivery = queue!
    drain!

    expect(delivery.reload).to have_attributes(status: "failed", attempts: described_class::MAX_ATTEMPTS,
                                               error_code: "unexpected", last_error: "ArgumentError")
  end

  it "records record_gone when the inquiry was deleted first, and never re-sends a delivered row" do
    delivery = queue!
    inquiry.destroy!
    drain!
    expect(delivery.reload).to have_attributes(status: "failed", error_code: "record_gone")

    delivered = NotificationDelivery.create!(alert_kind: "new_inquiry", subject_type: "Inquiry", subject_id: 0, status: "delivered")
    StaffAlertEmail.custom_sender = ->(_e) { calls << 1; {} }
    described_class.perform_now(delivered.id)
    expect(calls).to be_empty
  end

  it "never turns a delivered row back into a failed one, even if a duplicate job run fails" do
    delivered = NotificationDelivery.create!(alert_kind: "new_inquiry", subject_type: "Inquiry", subject_id: 0, status: "delivered")
    delivered.mark_failed!("provider_unavailable", "late duplicate")
    delivered.note_retry!("provider_unavailable", "late duplicate")
    expect(delivered.reload).to have_attributes(status: "delivered", error_code: nil, last_error: nil)
  end

  it "counts a row still queued after #{NotificationDelivery::STUCK_AFTER.inspect} as needing attention" do
    delivery = queue!
    expect(NotificationDelivery.needing_attention).not_to include(delivery)
    travel 31.minutes do
      expect(NotificationDelivery.needing_attention).to include(delivery)
      expect(delivery.problem_payload[:problem_code]).to eq("stuck")
    end
    travel 8.days do
      expect(NotificationDelivery.needing_attention).not_to include(delivery)
    end
  end

  it "retries saving a sent alert in place, and never sends it again" do
    StaffAlertEmail.custom_sender = ->(_e) { calls << 1; { status: "delivered", id: "re_once" } }
    failures = 2
    original = NotificationDelivery.instance_method(:mark_delivered!)
    allow_any_instance_of(NotificationDelivery).to receive(:mark_delivered!) do |delivery, **kwargs|
      if failures.positive?
        failures -= 1
        raise ActiveRecord::StatementTimeout
      end
      original.bind_call(delivery, **kwargs)
    end
    delivery = queue!
    drain!

    expect(calls.size).to eq(1)
    expect(delivery.reload).to have_attributes(status: "delivered", provider_message_id: "re_once")
    expect(enqueued_jobs).to be_empty
  end

  it "hands a sent alert it still can't save to RecordStaffAlertDeliveryJob, which records it without sending" do
    StaffAlertEmail.custom_sender = ->(_e) { calls << 1; { status: "delivered", id: "re_once" } }
    delivery = queue!
    allow_any_instance_of(NotificationDelivery).to receive(:mark_delivered!).and_raise(ActiveRecord::StatementTimeout)
    perform_enqueued_jobs(only: described_class)

    expect(calls.size).to eq(1)
    expect(delivery.reload.status).to eq("queued")
    expect(enqueued_jobs.map { |j| j["job_class"] }).to eq([ "RecordStaffAlertDeliveryJob" ])

    allow_any_instance_of(NotificationDelivery).to receive(:mark_delivered!).and_call_original
    drain!
    expect(calls.size).to eq(1)
    expect(delivery.reload).to have_attributes(status: "delivered", recipient_count: 1, provider_message_id: "re_once")
    expect(NotificationDelivery.needing_attention).not_to include(delivery)
  end

  it "logs the delivery, reference and message id when even the hand-off can't be queued" do
    StaffAlertEmail.custom_sender = ->(_e) { calls << 1; { status: "delivered", id: "re_once" } }
    delivery = queue!
    allow_any_instance_of(NotificationDelivery).to receive(:mark_delivered!).and_raise(ActiveRecord::StatementTimeout)
    allow(RecordStaffAlertDeliveryJob).to receive(:perform_later).and_raise(ActiveRecord::ConnectionNotEstablished)
    allow(Rails.logger).to receive(:error)

    expect { perform_enqueued_jobs(only: described_class) }.not_to raise_error
    expect(calls.size).to eq(1)
    expect(Rails.logger).to have_received(:error).with(
      a_string_including("delivery=#{delivery.id}", "reference=#{delivery.reference}", "message_id=re_once",
                         "ActiveRecord::ConnectionNotEstablished")
    )
  end

  it "marks the row queue_failed when the job can't be queued, and keeps the customer's submission" do
    allow(described_class).to receive(:perform_later).and_raise(ActiveRecord::ConnectionNotEstablished)
    expect { queue! }.not_to raise_error
    delivery = NotificationDelivery.last
    expect(delivery).to have_attributes(status: "failed", error_code: "queue_failed", subject_id: inquiry.id)
    expect(delivery.problem_payload[:problem]).to eq(NotificationDelivery::PROBLEM_WORDS["queue_failed"])
  end

  it "still returns normally when the database is down for every write" do
    allow(described_class).to receive(:perform_later).and_raise(ActiveRecord::ConnectionNotEstablished)
    allow_any_instance_of(NotificationDelivery).to receive(:mark_failed!).and_raise(ActiveRecord::ConnectionNotEstablished)
    expect { queue! }.not_to raise_error

    allow(NotificationDelivery).to receive(:create!).and_raise(ActiveRecord::ConnectionNotEstablished)
    expect(queue!).to be_nil
  end
end
