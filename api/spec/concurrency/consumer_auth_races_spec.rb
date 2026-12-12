require "rails_helper"

# Real races: separate threads, separate database connections, committed data (no transactional
# wrapper), all released at once. They prove ConsumerAuthLock serializes every write path.
RSpec.describe "Consumer auth concurrency (ConsumerAuthLock)" do
  self.use_transactional_tests = false

  let(:phone) { demo_phone(1) }

  before do
    stub_env("OTP_DELIVERY_MODE" => "sandbox", "SANDBOX_OTP_ALLOWLIST" => demo_phone(1), "PLATFORM_MODE" => nil)
    capture_sandbox_otps!
  end

  # Committed rows are removed here. audit_logs is append-only by database trigger (UPDATE, DELETE
  # and TRUNCATE all raise), so the closure audit rows these races write cannot be cleaned up; every
  # audit assertion in the suite is scoped by target_id instead, and account ids are never reused.
  after do
    purge_consent_events!(ConsentEvent.where(consumer_account_id: ConsumerAccount.select(:id)))
    ConsumerAccount.delete_all
    ConsumerPhoneGuard.delete_all
    ConsumerEmailGuard.delete_all
  end

  # Each racer holds its own connection before the gate opens, so the pool (minus the main
  # thread's connection) bounds how many can truly start together.
  def racers
    ActiveRecord::Base.connection_pool.size - 1
  end

  # Runs each block in its own thread and connection. Every thread first checks out and touches its
  # connection, then reports ready; the gate opens only once all are ready. Returns each block's
  # value, or the exception it raised. A thread still running after 30s fails the example.
  def race(*blocks)
    raise ArgumentError, "pool too small for #{blocks.size} racers" if blocks.size > racers

    ready = Queue.new
    gate = Queue.new
    threads = blocks.map do |block|
      Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do |connection|
          connection.select_value("SELECT 1")
          ready << true
          next :aborted if gate.pop == :abort

          block.call
        rescue StandardError => e
          e
        end
      end
    end
    opened = false
    begin
      blocks.size.times { ready.pop(timeout: 30) || raise("racer never became ready") }
      blocks.size.times { gate << :go }
      opened = true
      threads.map do |thread|
        raise "racer did not finish within 30s (possible deadlock)" if thread.join(30).nil?

        thread.value
      end
    ensure
      # On any failure: release racers still waiting at the gate, then stop anything still running,
      # so no thread keeps a pooled connection (or its row locks) into the next example.
      blocks.size.times { gate << :abort } unless opened
      threads.each do |thread|
        next if thread.join(5)

        thread.kill
        thread.join(5)
      end
    end
  end

  def signup_params(**overrides)
    { birth_date: "1990-06-15", phone: phone, exclusion_attested: true, guam_residency_attested: true }.merge(overrides)
  end

  describe "email sign-in" do
    before do
      stub_env("MEMBER_EMAIL_SIGNIN_ALLOWLIST" => "racer@example.test", "EMAIL_DELIVERY_MODE" => nil)
      capture_email_codes!
    end

    let(:email_params) { { birth_date: "1990-06-15", email: "racer@example.test", exclusion_attested: true, guam_residency_attested: true } }

    it "makes one account when the same address joins twice at once, and counts both against its limit" do
      results = race(
        -> { ConsumerSignup.call(params: email_params, remote_ip: "203.0.113.10") },
        -> { ConsumerSignup.call(params: email_params, remote_ip: "203.0.113.11") }
      )

      expect(results).to all(be_a(ConsumerSignup::Outcome))
      expect(ConsumerAccount.where(email_digest: ConsumerEmail.digest("racer@example.test")).count).to eq(1)
      expect(ConsumerEmailGuard.sole.otp_request_times.size).to eq(2)
      # Only the newer code is live.
      expect(ConsumerOtpChallenge.where(consumed_at: nil).count).to eq(1)
    end

    it "uses the post-lock resolution: an address that turns ambiguous mid-request creates nothing (Neon r2 SF-2)" do
      first = create_active_member!(demo_phone(1))
      first.update!(email: "racer@example.test", email_verified_at: Time.current)
      second = create_active_member!(demo_phone(2))
      second.update!(email: "racer@example.test")
      token = EmailConfirmation.token_for(second, issued_at: Time.current)

      # Right after the first read (which sees only `first`), the second member confirms the same
      # address on another connection and commits, before the signup locks anything.
      confirmed = nil
      reads = 0
      allow(ConsumerEmailSignIn).to receive(:resolve).and_wrap_original do |original, *args|
        result = original.call(*args)
        reads += 1
        if reads == 1
          Thread.new { ActiveRecord::Base.connection_pool.with_connection { confirmed = EmailConfirmation.confirm!(token) } }.join
        end
        result
      end

      outcome = ConsumerSignup.call(params: email_params, remote_ip: "203.0.113.10")

      expect(confirmed).to eq(:confirmed)
      expect(reads).to be >= 3 # first read, a re-read that moved, a re-read that held
      expect(outcome.issued.inline_code).to be_nil
      expect(ConsumerAccount.where(email_digest: ConsumerEmail.digest("racer@example.test")).pluck(:id)).to contain_exactly(first.id, second.id)
      expect(ConsumerOtpChallenge.count).to eq(0)
    end

    it "lets exactly one of two simultaneous wrong-code runs reach the lockout" do
      ConsumerSignup.call(params: email_params, remote_ip: "203.0.113.10")
      4.times { expect { ConsumerOtpVerification.call(params: { email: "racer@example.test", code: "000000" }) }.to raise_error(ConsumerAuthError) }

      results = race(
        -> { ConsumerOtpVerification.call(params: { email: "racer@example.test", code: "000000" }) },
        -> { ConsumerOtpVerification.call(params: { email: "racer@example.test", code: "000000" }) }
      )
      expect(results.map(&:code).sort).to eq(%w[otp_locked otp_locked])
      expect(ConsumerEmailGuard.sole.failed_attempts).to eq(5)
    end
  end

  def create_member!
    code = ConsumerSignup.call(params: signup_params, remote_ip: "203.0.113.10").issued.inline_code
    ConsumerOtpVerification.call(params: { phone: phone, code: code })
    ConsumerPhoneGuard.delete_all # start each race with a fresh per-number window
    ConsumerAccount.find_by!(phone_e164: phone)
  end

  def unexpected_errors(results)
    results.select { |result| result.is_a?(Exception) && !result.is_a?(ConsumerAuthError) }
  end

  it "N simultaneous /otp requests for one number create and send at most the limit" do
    expect(racers).to be > ConsumerPhoneGuard::MAX_SENDS_PER_WINDOW
    create_member!
    sandbox_outbox.clear

    results = race(*Array.new(racers) { -> { ConsumerOtpRequest.call(params: { phone: phone }, remote_ip: "203.0.113.10") } })

    expect(unexpected_errors(results)).to be_empty
    issued = results.grep(ConsumerOtpIssuer::Issued)
    refused = results.grep(ConsumerAuthError)
    expect(issued.size).to eq(ConsumerPhoneGuard::MAX_SENDS_PER_WINDOW)
    expect(refused.map(&:status).uniq).to eq([ :too_many_requests ])
    expect(ConsumerOtpChallenge.where(purpose: "sign_in").count).to eq(ConsumerPhoneGuard::MAX_SENDS_PER_WINDOW)
    expect(sandbox_outbox.size).to be <= ConsumerPhoneGuard::MAX_SENDS_PER_WINDOW
  end

  it "simultaneous first-time signups for one number create one account and never a 500" do
    results = race(*Array.new(racers) { |i| -> { ConsumerSignup.call(params: signup_params(email: "race#{i}@example.test"), remote_ip: "203.0.113.10") } })

    expect(unexpected_errors(results)).to be_empty
    expect(ConsumerAccount.count).to eq(1)
    expect(results.grep(ConsumerSignup::Outcome).size).to eq(ConsumerPhoneGuard::MAX_SENDS_PER_WINDOW)
    expect(ConsumerOtpChallenge.where(consumed_at: nil).count).to eq(1)
  end

  it "closure racing /otp leaves zero challenges on the closed account" do
    account = create_member!

    results = race(
      -> { ConsumerOtpRequest.call(params: { phone: phone }, remote_ip: "203.0.113.10") },
      -> { ConsumerAccountClosure.call(account: account) },
      -> { ConsumerOtpRequest.call(params: { phone: phone }, remote_ip: "203.0.113.10") }
    )

    expect(unexpected_errors(results)).to be_empty
    expect(account.reload).to be_closed
    expect(ConsumerOtpChallenge.where(consumer_account_id: account.id).count).to eq(0)
  end

  it "closure racing a correct /otp/verify leaves zero live sessions" do
    account = create_member!
    code = ConsumerOtpRequest.call(params: { phone: phone }, remote_ip: "203.0.113.10").inline_code

    results = race(
      -> { ConsumerOtpVerification.call(params: { phone: phone, code: code }) },
      -> { ConsumerAccountClosure.call(account: account) }
    )

    expect(unexpected_errors(results)).to be_empty
    expect(account.reload).to be_closed
    expect(ConsumerSession.where(consumer_account_id: account.id).live.count).to eq(0)
  end

  it "two simultaneous closures write exactly one audit row" do
    account = create_member!

    results = race(-> { ConsumerAccountClosure.call(account: account) }, -> { ConsumerAccountClosure.call(account: account) })

    expect(results).to contain_exactly(:closed, :already_closed)
    expect(AuditLog.where(action: "consumer.account_closed", target_id: account.id.to_s).count).to eq(1)
  end

  it "two simultaneous refreshes of one token (two tabs): one rotates, the other is told to retry" do
    account = create_member!
    refresh = ConsumerAuthLock.for_account(account) { |locked| ConsumerTokens.issue!(locked) }.refresh_token

    results = race(-> { ConsumerTokens.refresh!(refresh) }, -> { ConsumerTokens.refresh!(refresh) })

    expect(unexpected_errors(results)).to be_empty
    expect(results.grep(ConsumerTokens::Pair).size).to eq(1)
    expect(results.grep(ConsumerAuthError).map(&:code)).to eq([ "refresh_in_progress" ])
    session = ConsumerRefreshToken.find_by!(token_digest: Digest::SHA256.hexdigest(refresh)).consumer_session
    expect(session.reload).not_to be_revoked
    expect(session.consumer_refresh_tokens.current.count).to eq(1)

    # The same token again once the grace has passed is a leak: the session ends.
    travel(ConsumerTokens::REUSE_GRACE + 1.second) do
      expect { ConsumerTokens.refresh!(refresh) }.to raise_error(ConsumerAuthError) { |e| expect(e.code).to eq("invalid_refresh_token") }
    end
    expect(session.reload.revoked_reason).to eq("refresh_token_reuse")
  end

  it "N simultaneous wrong-code verifies are each counted once and the lockout holds" do
    # Clamp so the race always crosses the threshold by exactly one, whatever RAILS_MAX_THREADS is.
    count = [ racers, ConsumerPhoneGuard::MAX_FAILED_ATTEMPTS + 1 ].min
    expect(count).to be >= 3
    create_member!
    code = ConsumerOtpRequest.call(params: { phone: phone }, remote_ip: "203.0.113.10").inline_code
    wrong = code[0, 5] + ((code[5].to_i + 1) % 10).to_s # differs from the live code in the last digit
    guard = ConsumerPhoneGuard.find_by!(phone_digest: ConsumerPhone.digest(phone))
    # Pre-seed so the (count - 1)th racing miss is the MAX_FAILED_ATTEMPTS-th miss.
    preseed = ConsumerPhoneGuard::MAX_FAILED_ATTEMPTS - (count - 1)
    guard.update!(failed_attempt_times: Array.new(preseed) { Time.current })
    sessions_before = ConsumerSession.count

    results = race(*Array.new(count) { -> { ConsumerOtpVerification.call(params: { phone: phone, code: wrong }) } })

    expect(unexpected_errors(results)).to be_empty
    # count - 2 misses stay under the limit, one locks, the last is refused while locked (not counted).
    expect(results.map(&:code).tally).to eq("otp_invalid" => count - 2, "otp_locked" => 2)
    guard.reload
    expect(guard.failed_attempts).to eq(ConsumerPhoneGuard::MAX_FAILED_ATTEMPTS)
    expect(guard).to be_locked
    expect(ConsumerSession.count).to eq(sessions_before)
  end

  it "closure racing a refresh leaves zero live sessions and one audit row" do
    account = create_member!
    refresh = ConsumerAuthLock.for_account(account) { |locked| ConsumerTokens.issue!(locked) }.refresh_token

    results = race(-> { ConsumerTokens.refresh!(refresh) }, -> { ConsumerAccountClosure.call(account: account) })

    expect(unexpected_errors(results)).to be_empty
    expect(results).to include(:closed)
    expect(account.reload).to be_closed
    expect(ConsumerSession.where(consumer_account_id: account.id).live.count).to eq(0)
    expect(AuditLog.where(action: "consumer.account_closed", target_id: account.id.to_s).count).to eq(1)
  end

  it "retention skips a row another connection has locked instead of waiting on it" do
    account = ConsumerAccount.create!(
      phone_e164: demo_phone(2), age_verified_at: Time.current,
      exclusion_attested_at: Time.current, residency_attested_at: Time.current
    )
    dead = lambda do |label|
      account.consumer_sessions.create!(
        public_id: "retention-#{label}", refresh_expires_at: 10.days.ago,
        absolute_expires_at: 10.days.ago, revoked_at: 10.days.ago
      )
    end
    locked_session = dead.call("locked")
    free_session = dead.call("free")

    holding = Queue.new
    release = Queue.new
    holder = Thread.new do
      ActiveRecord::Base.connection_pool.with_connection do
        ConsumerSession.transaction do
          ConsumerSession.lock.find(locked_session.id) # connection B: SELECT ... FOR UPDATE
          holding << true
          release.pop
        end
      end
    end

    begin
      expect(holding.pop(timeout: 10)).to be(true)

      runner = Thread.new do
        ActiveRecord::Base.connection_pool.with_connection { ConsumerAuthRetentionJob.perform_now } # connection A
      end
      finished = runner.join(5)

      expect(finished).not_to be_nil, "retention blocked on a row locked by another connection"
      expect(runner.value).to include(sessions: 1)
      expect(ConsumerSession.exists?(free_session.id)).to be(false)
      expect(ConsumerSession.exists?(locked_session.id)).to be(true)
    ensure
      release << true
      holder.join(10)
      runner&.join(10)
    end
  end

  it "preview purge waits for an in-flight /otp on a claimed account and counts every challenge it deletes" do
    account = create_member!
    challenges_before = ConsumerOtpChallenge.where(consumer_account_id: account.id).count
    # The purge requires a "preview" DB marker. A committed preview marker can never be deleted again
    # (database trigger), so the marker read is stubbed instead of written.
    allow(PlatformRuntimeMarker).to receive(:first).and_return(PlatformRuntimeMarker.new(platform_environment: "preview"))
    # Likewise, its append-only "preview.pii_purged" audit row would outlive this example and break
    # other specs that count those rows; the counts are asserted from the job's return value instead.
    allow(AuditLog).to receive(:record!)

    holding = Queue.new
    release = Queue.new
    # Connection B: an /otp mid-flight, holding ConsumerAuthLock (and the account row) after
    # writing a new challenge, not yet committed.
    otp = Thread.new do
      ActiveRecord::Base.connection_pool.with_connection do
        ConsumerAuthLock.for_phone(phone) do |locked, at|
          ConsumerOtpIssuer.create_challenge!(account: locked, contact: ConsumerOtpContact.new("phone", phone), purpose: "sign_in",
                                              remote_ip: "203.0.113.10", now: at)
          holding << true
          release.pop
        end
      end
    end

    begin
      expect(holding.pop(timeout: 10)).to be(true)
      purge = Thread.new do
        ActiveRecord::Base.connection_pool.with_connection do
          PreviewPiiPurgeJob.perform_now(cutoff: 1.minute.from_now, env: { "PLATFORM_MODE" => "preview" })
        end
      end
      # Let the purge reach the account row lock and wait on it, then let the /otp commit.
      deadline = Time.now + 10
      observed_lock_wait = false
      until observed_lock_wait || Time.now > deadline
        observed_lock_wait = ActiveRecord::Base.connection.select_value(
          "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'"
        ).to_i.positive?
        sleep 0.05 unless observed_lock_wait
      end
      # Without an observed wait the race never happened, and the count check below would prove nothing.
      expect(observed_lock_wait).to be(true), "the purge never waited on the account row lock"
      release << true
      expect(purge.join(15)).not_to be_nil
      result = purge.value

      expect(ConsumerAccount.exists?(account.id)).to be(false)
      expect(ConsumerOtpChallenge.where(consumer_account_id: account.id).count).to eq(0)
      expect(result[:purged_consumer_accounts_count]).to eq(1)
      expect(result[:purged_consumer_otp_challenges_count]).to eq(challenges_before + 1)
    ensure
      release << true
      otp.join(10)
      purge&.join(10)
    end
  end

  # Slice N2: a double tap on "Yes, text me" or on an unsubscribe button writes one consent event.
  describe "marketing consent double submits" do
    it "records one opt-in when the same Preferences request lands twice at once" do
      account = create_active_member!(phone)
      params = { sms_marketing_opt_in: true, sms_consent_text_version: ConsentWording.version("sms_app") }
      results = race(-> { ConsumerPreferences.update!(account: account, params: params) },
                     -> { ConsumerPreferences.update!(account: account, params: params) })

      expect(results).to all(be_a(ConsumerAccount))
      expect(ConsentEvent.where(consumer_account_id: account.id).pluck(:action)).to eq([ "opt_in" ])
      expect(account.reload.sms_marketing_opt_in).to be(true)
    end

    it "records one opt-out when an unsubscribe link is posted twice at once" do
      account = create_active_member!(phone)
      ActiveRecord::Base.transaction do
        ConsentRecorder.opt_in!(account: account, channel: "sms", source: "signup", version: "v1", text: "words",
                                at: Time.current)
      end
      target = MarketingUnsubscribe.resolve(MarketingUnsubscribe.token_for(account, "sms"))
      results = race(-> { MarketingUnsubscribe.unsubscribe!(target) },
                     -> { MarketingUnsubscribe.unsubscribe!(target) })

      expect(results).to contain_exactly(:unsubscribed, :already)
      expect(ConsentEvent.where(consumer_account_id: account.id).order(:occurred_at, :id).pluck(:action)).to eq(%w[opt_in opt_out])
    end
  end
end
