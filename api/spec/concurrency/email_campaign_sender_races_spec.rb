require "rails_helper"

# Slice N4: send jobs running at the same time. Separate threads and database connections,
# committed data. The first job to claim a batch holds its row locks until the other has finished,
# so the second really runs while the first is mid-batch.
RSpec.describe "Email campaign sending concurrency" do
  self.use_transactional_tests = false

  before do
    @members = []
    @campaigns = []
    @staff = staff_with_roles!("owner")
    @hq = Branch.find_by(slug: MemberEmail::HQ_SLUG)
    # A missing seed is a broken test database: fail, don't skip (p3.02).
    raise "needs the seeded guam-hq island: run RAILS_ENV=test bin/rails db:seed" if @hq.nil?
    @hq_address = @hq.address
    @hq.update_columns(address: "Sample address\nTamuning, Guam 96913")
    stub_env("EMAIL_DELIVERY_MODE" => nil, "RESEND_API_KEY" => "re_spec_key", "PLATFORM_MODE" => nil)
    stub_const("EmailCampaignSender::BATCH_SIZE", 2)
    # audit_logs is append-only (exempt from the committed-rows guard); the audit is covered in
    # email_campaign_sender_spec.
    allow(AuditLog).to receive(:record!)
    @sent = []
    mutex = Mutex.new
    StaffAlertEmail.custom_sender = lambda do |mail|
      mutex.synchronize { @sent << mail }
      { status: "delivered", id: "re_race_#{SecureRandom.hex(4)}" }
    end
  end

  after do
    restore_consumer_env!
    ids = @members.map(&:id)
    EmailCampaignRecipient.where(email_campaign_id: @campaigns.map(&:id)).delete_all
    EmailCampaign.where(id: @campaigns.map(&:id)).delete_all
    purge_consent_events!(ConsentEvent.where(consumer_account_id: ids))
    ConsumerAccount.where(id: ids).delete_all
    @hq&.update_columns(address: @hq_address)
    StaffRoleAssignment.where(staff_user_id: @staff.id).delete_all
    StaffUser.where(id: @staff.id).delete_all
  end

  def campaign!(subject)
    EmailCampaign.create!(subject: subject, body_markdown: "Spec body", segment: { "kind" => "all_opted_in" },
                          status: "approved", created_by_staff_user: @staff, approved_by_staff_user: @staff,
                          approved_at: Time.current).tap { |c| @campaigns << c }
  end

  def race(*blocks)
    gate = Queue.new
    threads = blocks.map do |block|
      Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do
          gate.pop
          block.call
        rescue StandardError => e
          e
        end
      end
    end
    blocks.size.times { gate << :go }
    threads.map do |thread|
      raise "racer did not finish within 30s (possible deadlock)" if thread.join(30).nil?

      thread.value
    end
  end

  # The first claim waits (rows locked) until the other racer has finished.
  def hold_first_claim
    release = Queue.new
    holder = nil
    mutex = Mutex.new
    held = false
    sub = ActiveSupport::Notifications.subscribe("claim.email_campaign_sender") do |*, payload|
      # The other job found nothing left to claim: the race happened, let the first one go on.
      if payload[:count].zero?
        release << true if mutex.synchronize { holder && holder != Thread.current }
        next
      end
      next unless mutex.synchronize { holder.nil? && (holder = Thread.current) }

      held = true
      raise "the other job never finished while the first held its batch" if release.pop(timeout: 10).nil?
    end
    [ release, -> { held }, sub ]
  end

  it "sends each member one email when two jobs run the same campaign at once" do
    5.times { |n| @members << email_member!(demo_phone(430 + n), email: "race#{n}@example.test") }
    campaign = campaign!("Spec race one")
    EmailCampaignSender.start!(campaign)
    EmailCampaignSender.build_recipients!(campaign.reload)

    _release, held, sub = hold_first_claim
    job = -> { EmailCampaignSender.run!(campaign.id) }
    results = begin
      race(job, job)
    ensure
      ActiveSupport::Notifications.unsubscribe(sub)
    end

    expect(held.call).to be(true)
    expect(results).to all(be_in(%i[done retry_later]))
    rows = campaign.recipients.where(consumer_account_id: @members.map(&:id))
    expect(rows.pluck(:status).uniq).to eq([ "sent" ])
    expect(@sent.size).to eq(5)
    expect(@sent.map { |m| m[:idempotency_key] }.uniq.size).to eq(5)
    expect(campaign.reload.status).to eq("sent")
  end

  it "keeps the frequency cap when two campaigns send to the same members at once" do
    3.times { |n| @members << email_member!(demo_phone(440 + n), email: "cap#{n}@example.test") }
    first = campaign!("Spec race cap A")
    second = campaign!("Spec race cap B")
    [ first, second ].each do |c|
      EmailCampaignSender.start!(c)
      EmailCampaignSender.build_recipients!(c.reload)
    end

    _release, held, sub = hold_first_claim
    job = lambda do |c|
      -> { EmailCampaignSender.run!(c.id) }
    end
    begin
      race(job.call(first), job.call(second))
    ensure
      ActiveSupport::Notifications.unsubscribe(sub)
    end

    expect(held.call).to be(true)
    ids = @members.map(&:id)
    sent = EmailCampaignRecipient.where(email_campaign_id: [ first.id, second.id ], consumer_account_id: ids, status: "sent")
    expect(sent.group(:consumer_account_id).count.values).to eq([ 1, 1, 1 ])
    capped = EmailCampaignRecipient.where(email_campaign_id: [ first.id, second.id ], consumer_account_id: ids, status: "skipped")
    expect(capped.pluck(:skip_reason).uniq).to eq([ "frequency_cap" ])
    expect(capped.count).to eq(3), EmailCampaignRecipient.where(consumer_account_id: ids).pluck(:email_campaign_id, :status, :skip_reason).inspect
  end
end
