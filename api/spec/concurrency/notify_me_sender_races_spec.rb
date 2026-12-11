require "rails_helper"

# Slice N3: two Notify me sweeps at once (the recurring one and the one a restock queues). Separate
# threads and database connections, committed data. The first sweep to claim a batch holds its row
# locks until the second has finished, so the second really runs while the first is mid-send.
RSpec.describe "Notify me sending concurrency" do
  self.use_transactional_tests = false

  before do
    @preexisting_category_ids = BrandCategory.pluck(:id)
    @brand = promo_brand("spec-notify-race-#{SecureRandom.hex(3)}")
    @promotion = create_promotion!(brands: [ @brand ], starts_at: 1.minute.ago)
    @members = []
    stub_const("NotifyMeSender::BATCH_SIZE", 2)
    # audit_logs is append-only (and exempt from the committed-rows guard): a committed entry here
    # would stay behind for every later spec. The audit is covered in notify_me_sender_spec.
    allow(AuditLog).to receive(:record!)
  end

  after do
    restore_consumer_env!
    ids = @members.map(&:id)
    interest_ids = NotifyInterest.where(consumer_account_id: ids).pluck(:id)
    NotificationDelivery.where(alert_kind: "notify_me", subject_id: interest_ids).delete_all
    NotifyInterest.where(id: interest_ids).delete_all
    purge_consent_events!(ConsentEvent.where(consumer_account_id: ids))
    ConsumerAccount.where(id: ids).delete_all
    PromotionBrand.where(promotion_id: @promotion.id).delete_all
    Promotion.where(id: @promotion.id).delete_all
    Brand.where(id: @brand.id).delete_all
    BrandCategory.where.not(id: @preexisting_category_ids).delete_all
  end

  # Runs each block in its own thread and connection; returns each block's value or exception.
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

  it "tells each member once and queues each email once" do
    5.times do |n|
      account = n.even? ? email_member!(demo_phone(120 + n), email: "race-#{n}@example.test") : create_active_member!(demo_phone(120 + n))
      @members << account
      notify_interest!(account, @promotion)
    end

    release = Queue.new
    holder = nil
    mutex = Mutex.new
    held = false
    sub = ActiveSupport::Notifications.subscribe("claim.notify_me_sender") do
      next unless mutex.synchronize { holder.nil? && (holder = Thread.current) }

      held = true
      # The other sweep must finish while this one holds its batch, or the race didn't happen.
      released = release.pop(timeout: 10)
      raise "the second sweep never finished while the first held its batch" if released.nil?
    end
    sweep = lambda do
      outcome = NotifyMeSender.send_for!("promotion", @promotion.id)
      release << true
      outcome
    end
    results = begin
      race(sweep, sweep)
    ensure
      ActiveSupport::Notifications.unsubscribe(sub)
    end

    expect(held).to be(true)
    expect(results).to all(be_a(NotifyMeSender::Outcome))
    # The second sweep took the rows the first hadn't locked, while the first held its batch.
    expect(results.map(&:notified)).to all(be_positive)
    expect(results.sum(&:notified)).to eq(5)
    expect(results.sum(&:emailed)).to eq(3)

    interests = NotifyInterest.where(consumer_account_id: @members.map(&:id))
    expect(interests.notified.count).to eq(5)
    expect(NotificationDelivery.where(alert_kind: "notify_me", subject_id: interests.select(:id))
                               .group(:subject_id).count.values).to eq([ 1, 1, 1 ])

    expect(NotifyMeSender.send_for!("promotion", @promotion.id)).to have_attributes(notified: 0, emailed: 0)
  end
end
