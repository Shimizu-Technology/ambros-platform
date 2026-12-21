require "rails_helper"

RSpec.describe "Admin Rewards QR batches", type: :request do
  include ActiveJob::TestHelper

  let!(:guam) do
    Branch.find_or_create_by!(slug: "guam-hq") do |b|
      b.name = "Guam Headquarters"
      b.territory_code = "GU"
      b.timezone = "Pacific/Guam"
    end
  end
  let!(:store) do
    PickupStore.find_or_create_by!(slug: "guam-tamuning-central") do |s|
      s.name = "Tamuning Pickup Point"
      s.village = "Tamuning"
    end
  end

  def staff(role, tag: "all", **scope)
    handle = "#{role.tr('_', '-')}-#{tag}"
    user = StaffUser.create!(clerk_user_id: "user_qr_#{handle}", email: "#{handle}-qr@example.test",
                             full_name: "Synthetic #{role.titleize}")
    LegacyStaffRoles.assign!(user, role, **scope)
    user
  end

  let(:brand) { reward_brand(slug: "spec-lager", name: "Spec Lager") }
  let(:tobacco_brand) { reward_brand(slug: "spec-tobacco-co", category_slug: "tobacco", name: "Spec Tobacco Co") }
  let(:expires_on) { (Time.current.in_time_zone("Pacific/Guam").to_date + 30).iso8601 }
  let(:valid_params) do
    { reward_qr_batch: { brand_id: brand.id, label: "Spec 12-pack demo", points_value: 15, codes_count: 3, expires_on: expires_on } }
  end

  before { configure_test_clerk_jwks! }

  def as(user)
    auth_headers(build_staff_jwt(sub: user.clerk_user_id, mfa: true)).merge("Content-Type" => "application/json")
  end

  def create_batch(user, params = valid_params)
    post "/api/v1/admin/reward_qr_batches", params: params.to_json, headers: as(user)
  end

  # The card file's drawing, with each page's Flate stream inflated.
  def pdf_text(pdf)
    pdf.b.scan(/stream\n(.*?)\nendstream/m).flatten.map { |stream| Zlib::Inflate.inflate(stream) }.join("\n")
  end

  def tokens_in(file)
    text = file.start_with?("%PDF") ? pdf_text(file) : file
    text.scan(/\(([0-9A-Z]{4}(?:-[0-9A-Z]{4}){6})\)/).flatten.map { |display| RewardQrToken.normalize(display) }
  end

  describe "role matrix" do
    it "lets super_admin and marketing create batches" do
      [ staff("super_admin"), staff("marketing") ].each do |user|
        create_batch(user)
        expect(response).to have_http_status(:created), "#{user.primary_role}: #{response.body}"
      end
      expect(RewardQrBatch.count).to eq(2)
    end

    it "403s every other role on create, index and void, and creates nothing" do
      _batch, = create_qr_batch!(brand: brand)
      users = [
        staff("hr_manager"),
        staff("hr_manager", tag: "branch", branch: guam),
        staff("branch_manager", branch: guam),
        staff("rewards_ops"),
        staff("rewards_ops", tag: "store", pickup_store: store)
      ]
      users.each do |user|
        create_batch(user)
        expect(response).to have_http_status(:forbidden), "#{user.primary_role} create got #{response.status}"
        expect(response.parsed_body["code"]).to eq("insufficient_permission")

        get "/api/v1/admin/reward_qr_batches", headers: as(user)
        expect(response).to have_http_status(:forbidden)

        post "/api/v1/admin/reward_qr_batches/#{RewardQrBatch.first.id}/void", headers: as(user)
        expect(response).to have_http_status(:forbidden)
      end
      expect(RewardQrBatch.count).to eq(1)
      expect(RewardQrBatch.first.voided_at).to be_nil
    end

    it "refuses unauthenticated requests and consumer tokens (401)" do
      post "/api/v1/admin/reward_qr_batches", params: valid_params.to_json, headers: { "Content-Type" => "application/json" }
      expect(response).to have_http_status(:unauthorized)

      consumer = create_active_member!(demo_phone(1))
      post "/api/v1/admin/reward_qr_batches", params: valid_params.to_json,
                                              headers: bearer(member_access_token(consumer)).merge("Content-Type" => "application/json")
      expect(response).to have_http_status(:unauthorized)
      expect(RewardQrBatch.count).to eq(0)
    end
  end

  describe "create and the one-time card file" do
    let(:marketing) { staff("marketing") }
    let(:storage) { PrivateDocumentStorage::MemoryAdapter.new }

    before { PrivateDocumentStorage.adapter = storage }

    def stored_file(batch)
      storage.objects.fetch(batch.reload.print_storage_key)[:body]
    end

    it "downloads the sample cards as an Owner and accepts a printed code after another refresh" do
      travel_to Time.iso8601("2027-01-12T12:00:00+10:00")
      owner = staff_with_roles!("owner")
      reward_brand
      env = { "API_PUBLIC_URL" => "https://api.example.test/", "SANDBOX_OTP_ALLOWLIST" => demo_phone(41) }
      allow(RewardQrCardPdfBuilder).to receive(:write).and_call_original
      perform_enqueued_jobs(only: RewardQrPrintJob) { PreviewDemoRefresh.call(env: env, out: StringIO.new) }
      batch = RewardQrBatch.find(SampleRecord.ids_for(RewardQrBatch).sole)
      expect(RewardQrCardPdfBuilder).to have_received(:write) do |_io, cards:, **|
        expect(cards.map(&:url)).to all(start_with("https://api.example.test/s/"))
      end
      post "/api/v1/admin/reward_qr_batches/#{batch.id}/download", headers: as(owner)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body).to include("content_type" => "application/pdf", "download_url" => storage.presigned_gets.sole[:url])
      pdf = stored_file(batch)
      expect(pdf).to start_with("%PDF")
      expect(pdf_text(pdf)).to include("+10 points", "Feb 28, 2027", "Card 12 of 12")
      tokens = tokens_in(pdf)
      expect(tokens.uniq.size).to eq(12)

      travel 2.days
      RewardQrPrintFile.purge_due!
      expect { PreviewDemoRefresh.call(env: env, out: StringIO.new) }.not_to have_enqueued_job(RewardQrPrintJob)
      member = ConsumerAccount.find_by!(public_reference: PreviewDemoRefresh::MEMBER_CODE)
      expect(RewardQrClaim.call(account: member, raw_code: tokens.first)).to have_attributes(points_earned: 10, balance: 80)
      hat = RewardItem.publicly_visible.find_by!(kind: "merch", points_cost: 80, is_sample: true)
      pickup = member.reward_redemptions.pending_pickup.where("pickup_window_ends_at > ?", Time.current).first!
      RewardRedemptionCreator.call(account: member, item_ref: hat.id, pickup_store_ref: pickup.pickup_store_id,
                                   pickup_date: pickup.pickup_date.iso8601, pickup_window: pickup.pickup_window,
                                   request_key: SecureRandom.uuid)
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(0)
      PreviewDemoRefresh.call(env: env, out: StringIO.new)
      expect(RewardLedgerEntry.balance_for(member.id)).to eq(70)
      expect(RewardQrClaim.call(account: member, raw_code: tokens.first).replayed).to be(true)
    end

    it "queues the batch (audited), then the job stores only HMAC digests and a private card file" do
      expect { create_batch(marketing) }.to have_enqueued_job(RewardQrPrintJob).on_queue("qr_print")

      expect(response).to have_http_status(:created)
      body = response.parsed_body
      expect(body).not_to have_key("pdf")
      batch = RewardQrBatch.find(body.dig("reward_qr_batch", "id"))
      expect(body["reward_qr_batch"]).to include("points_value" => 15, "codes_count" => 3, "claimed_count" => 0,
                                                 "status" => "active", "expires_on" => expires_on,
                                                 "print_format" => "pdf", "print_status" => "queued")
      expect(batch.expires_at).to be_within(1.second).of(Date.iso8601(expires_on).in_time_zone("Pacific/Guam").end_of_day)
      expect(batch.reward_qr_codes).to be_empty

      audit = AuditLog.find_by!(action: "reward_qr_batch.created", target_id: batch.id.to_s)
      expect(audit.actor_staff_user_id).to eq(marketing.id)
      expect(audit.metadata_json).to include("brand_slug" => "spec-lager", "codes_count" => 3, "points_value" => 15,
                                             "print_format" => "pdf")
      # The job is given the batch and the short-link host, never a token.
      expect(ActiveJob::Base.queue_adapter.enqueued_jobs.last[:args]).to eq([ batch.id, "http://www.example.com" ])

      perform_enqueued_jobs(only: RewardQrPrintJob)
      batch.reload
      expect(batch.print_status).to eq("ready")
      expect(batch.print_storage_key).to start_with("qr-print/#{batch.public_reference.downcase}-")
      expect(batch.print_file_expires_at).to be_within(5.seconds).of(24.hours.from_now)

      pdf = stored_file(batch)
      expect(pdf).to start_with("%PDF-1.4")
      expect(pdf_text(pdf)).to include("+15 points", "Spec Lager", "Card 3 of 3")
      tokens = tokens_in(pdf)
      expect(tokens.size).to eq(3)
      expect(tokens.uniq.size).to eq(3)
      expect(batch.reward_qr_codes.pluck(:code_hmac_hash)).to match_array(tokens.map { |t| RewardQrToken.digest(t) })
      expect(batch.reward_qr_codes.pluck(:serial)).to eq([ 1, 2, 3 ])

      # No column of any QR row, the audit log or the job queue holds a raw token.
      dump = ActiveRecord::Base.connection.select_values(
        "SELECT row_to_json(c)::text FROM reward_qr_codes c UNION ALL SELECT row_to_json(b)::text FROM reward_qr_batches b " \
        "UNION ALL SELECT row_to_json(a)::text FROM audit_logs a"
      ).join
      tokens.each { |t| expect(dump).not_to include(t) }

      get "/api/v1/admin/reward_qr_batches", headers: as(marketing)
      tokens.each { |t| expect(response.body).not_to include(t) }
      expect(response.body).not_to include("code_hmac_hash", batch.print_storage_key)
      expect(response.parsed_body["reward_qr_batches"].sole["print_status"]).to eq("ready")
    end

    it "makes a print-company CSV when asked, one row per card" do
      create_batch(marketing, valid_params.deep_merge(reward_qr_batch: { print_format: "csv", codes_count: 4 }))
      perform_enqueued_jobs(only: RewardQrPrintJob)
      batch = RewardQrBatch.last
      csv = stored_file(batch)
      expect(storage.objects[batch.print_storage_key][:content_type]).to eq("text/csv")
      expect(batch.print_storage_key).to end_with(".csv")
      lines = csv.split("\r\n")
      expect(lines.first).to eq(RewardQrCardCsvBuilder::HEADERS.map { |h| "\"#{h}\"" }.join(","))
      expect(lines.size).to eq(5)
      tokens = lines.drop(1).map { |line| RewardQrToken.normalize(line.split(",")[2].delete('"')) }
      expect(batch.reward_qr_codes.pluck(:code_hmac_hash)).to match_array(tokens.map { |t| RewardQrToken.digest(t) })
      expect(lines[1]).to include("/s/#{tokens.first}", "\"15\"", "\"Spec Lager\"", "\"#{expires_on}\"", batch.public_reference)
    end

    it "makes up to 5,000 cards in one run" do
      create_batch(marketing, valid_params.deep_merge(reward_qr_batch: { codes_count: 5_000, print_format: "csv" }))
      expect(response).to have_http_status(:created)
      perform_enqueued_jobs(only: RewardQrPrintJob)
      batch = RewardQrBatch.last
      expect(batch.reward_qr_codes.count).to eq(5_000)
      expect(batch.reward_qr_codes.distinct.count(:code_hmac_hash)).to eq(5_000)
      expect(batch.reward_qr_codes.maximum(:serial)).to eq(5_000)
    end

    it "prints the /s/ short link on this API's host (or REWARD_QR_SHORT_LINK_BASE_URL)" do
      stub_env("REWARD_QR_SHORT_LINK_BASE_URL" => "https://rewards-api.example.test")
      allow(RewardQrCardPdfBuilder).to receive(:write).and_call_original
      create_batch(marketing)
      perform_enqueued_jobs(only: RewardQrPrintJob)
      expect(RewardQrCardPdfBuilder).to have_received(:write) do |_io, cards:, **|
        expect(cards.map(&:url)).to all(match(%r{\Ahttps://rewards-api\.example\.test/s/[0-9A-Z]{28}\z}))
      end
    end

    it "keeps the tokens out of the log, from create through the job and the download" do
      log = capture_rails_log do
        create_batch(marketing)
        perform_enqueued_jobs(only: RewardQrPrintJob)
        post "/api/v1/admin/reward_qr_batches/#{RewardQrBatch.last.id}/download", headers: as(marketing)
      end
      tokens = tokens_in(storage.objects.values.sole[:body])
      expect(tokens.size).to eq(3)
      tokens.each { |t| expect(log).not_to include(t) }
    end

    it "422s a tobacco brand and writes nothing (no batch, codes, audit or job)" do
      expect { create_batch(marketing, valid_params.deep_merge(reward_qr_batch: { brand_id: tobacco_brand.id })) }
        .not_to have_enqueued_job(RewardQrPrintJob)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body.dig("details", "brand_id").join).to include("tobacco")
      expect(RewardQrBatch.count + RewardQrCode.count).to eq(0)
      expect(AuditLog.where(action: "reward_qr_batch.created")).to be_empty
    end

    it "422s bad counts, points, format, note, expiry and brand" do
      [
        { codes_count: 0 }, { codes_count: 5_001 }, { codes_count: 5_001, print_format: "csv" },
        { codes_count: 1_001, print_format: "pdf" }, { points_value: 0 }, { points_value: 1001 },
        { print_format: "docx" }, { note: "x" * 501 },
        { expires_on: "2020-01-01" }, { expires_on: "next week" }, { brand_id: 0 }, { label: " " }
      ].each do |override|
        create_batch(marketing, valid_params.deep_merge(reward_qr_batch: override))
        expect(response).to have_http_status(:unprocessable_content), "#{override} got #{response.status}"
      end
      expect(RewardQrBatch.count).to eq(0)
    end

    it "says plainly that a printable PDF stops at 1,000 cards and a print shop file at 5,000" do
      create_batch(marketing, valid_params.deep_merge(reward_qr_batch: { codes_count: 1_001, print_format: "pdf" }))
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"])
        .to eq("Codes count can be up to 1,000 as a printable PDF, or up to 5,000 as a file for a print shop")
      create_batch(marketing, valid_params.deep_merge(reward_qr_batch: { codes_count: 1_000, print_format: "pdf" }))
      expect(response).to have_http_status(:created)
      get "/api/v1/admin/reward_qr_batches", headers: as(marketing)
      expect(response.parsed_body.dig("limits", "pdf_codes_count")).to eq("max" => 1_000)
    end

    it "commits the job with the batch, so a batch that rolls back leaves no job behind" do
      with_solid_queue_adapter do
        allow(AuditLog).to receive(:record!).and_raise(ActiveRecord::StatementInvalid, "audit insert failed")
        expect { create_batch(marketing) }.to raise_error(ActiveRecord::StatementInvalid)
        expect(RewardQrBatch.count).to eq(0)
        expect(SolidQueue::Job.where(class_name: "RewardQrPrintJob").count).to eq(0)

        allow(AuditLog).to receive(:record!).and_call_original
        create_batch(marketing)
        job = SolidQueue::Job.find_by!(class_name: "RewardQrPrintJob")
        expect(job.queue_name).to eq("qr_print")
        expect(job.arguments["arguments"]).to eq([ RewardQrBatch.sole.id, "http://www.example.com" ])
      end
    end

    it "marks failed a batch whose job died (out of memory), and leaves live, young and void ones alone" do
      with_solid_queue_adapter do
        create_batch(marketing)
        dead = RewardQrBatch.last
        create_batch(marketing)
        alive = RewardQrBatch.last
        void = RewardQrBatch.create!(brand: brand, label: "Void", points_value: 5, codes_count: 3, expires_at: 30.days.from_now,
                                     voided_at: Time.current)
        dead_job = SolidQueue::Job.all.find { |job| job.arguments["arguments"].first == dead.id }
        # What an out-of-memory kill leaves once Solid Queue prunes the process: a failed execution.
        SolidQueue::ReadyExecution.where(job_id: dead_job.id).delete_all
        SolidQueue::FailedExecution.create!(job_id: dead_job.id, error: { exception_class: "SolidQueue::Processes::ProcessPrunedError" })

        expect(RewardQrPrintFile.reap_stale!(now: 10.minutes.from_now)).to eq(0)
        expect(RewardQrPrintPurgeJob.perform_now).to include(stale_marked_failed: 0)
        travel 31.minutes do
          expect(RewardQrPrintPurgeJob.perform_now).to include(stale_marked_failed: 1)
        end
        expect(dead.reload.print_status).to eq("failed")
        expect(alive.reload.print_status).to eq("queued")
        expect(void.reload.print_status).to eq("queued")

        get "/api/v1/admin/reward_qr_batches", headers: as(marketing)
        row = response.parsed_body["reward_qr_batches"].find { |b| b["id"] == dead.id }
        expect(row["print_status"]).to eq("failed")
      end
    end

    it "never fails a batch whose job moves from scheduled to ready while the reaper looks" do
      with_solid_queue_adapter do
        create_batch(marketing)
        batch = RewardQrBatch.last
        job = SolidQueue::Job.all.find { |row| row.arguments["arguments"].first == batch.id }
        # A retry waiting its turn.
        SolidQueue::ReadyExecution.where(job_id: job.id).delete_all
        SolidQueue::ScheduledExecution.create!(job_id: job.id, queue_name: job.queue_name, priority: job.priority,
                                               scheduled_at: 1.minute.from_now)

        # The dispatcher moves it to ready right after the reaper's first look at an execution table.
        moved = false
        move = lambda do |*, payload|
          next if moved || !payload[:sql].to_s.include?("solid_queue_ready_executions")

          moved = true
          SolidQueue::ScheduledExecution.where(job_id: job.id).delete_all
          SolidQueue::ReadyExecution.create!(job_id: job.id, queue_name: job.queue_name, priority: job.priority)
        end
        ActiveSupport::Notifications.subscribed(move, "sql.active_record") do
          expect(RewardQrPrintFile.reap_stale!(now: 31.minutes.from_now)).to eq(0)
        end

        expect(moved).to be(true)
        expect(batch.reload.print_status).to eq("queued")
      end
    end

    it "marks the batch failed, with no codes and no file, if the file can't be built (and logs no code)" do
      allow(RewardQrCardPdfBuilder).to receive(:write).and_raise(StandardError, "boom ABCD-EFGH")
      create_batch(marketing)
      batch = RewardQrBatch.last
      log = capture_rails_log do
        3.times { perform_enqueued_jobs(only: RewardQrPrintJob) }
      end
      batch.reload
      expect(batch.print_status).to eq("failed")
      expect(batch.reward_qr_codes).to be_empty
      expect(storage.objects).to be_empty
      expect(log).not_to include("boom")

      # Raised without the original attached, so nothing that quotes a card travels with it.
      other = RewardQrBatch.create!(brand: brand, label: "Again", points_value: 5, codes_count: 3, expires_at: 30.days.from_now)
      expect { RewardQrPrintJob.new.perform(other.id, "http://www.example.com") }
        .to raise_error(RewardQrPrintJob::BuildFailed) { |e| expect([ e.cause, e.message.include?("boom") ]).to eq([ nil, false ]) }

      post "/api/v1/admin/reward_qr_batches/#{batch.id}/download", headers: as(marketing)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("reward_qr_file_failed")
    end

    it "deletes the stored file and saves no codes when the batch is voided while the job runs" do
      create_batch(marketing)
      batch = RewardQrBatch.last
      allow(PrivateDocumentStorage).to receive(:put_object).and_wrap_original do |original, **kwargs|
        original.call(**kwargs).tap { batch.reload.update!(voided_at: Time.current) }
      end
      perform_enqueued_jobs(only: RewardQrPrintJob)
      expect(batch.reload.print_status).to eq("failed")
      expect(batch.reward_qr_codes).to be_empty
      expect(storage.objects).to be_empty
      expect(storage.deleted_keys.size).to eq(1)
    end

    it "never makes a second set of codes if the job runs twice" do
      create_batch(marketing)
      batch = RewardQrBatch.last
      RewardQrPrintJob.perform_now(batch.id, "http://www.example.com")
      key = batch.reload.print_storage_key
      RewardQrPrintJob.perform_now(batch.id, "http://www.example.com")
      expect(batch.reload.print_storage_key).to eq(key)
      expect(batch.reward_qr_codes.count).to eq(3)
      expect(storage.objects.keys).to eq([ key ])
    end
  end

  describe "download" do
    let(:marketing) { staff("marketing") }
    let(:storage) { PrivateDocumentStorage::MemoryAdapter.new }
    let(:batch) do
      create_batch(marketing)
      perform_enqueued_jobs(only: RewardQrPrintJob)
      RewardQrBatch.last
    end

    before { PrivateDocumentStorage.adapter = storage }

    def download(user, target = batch)
      post "/api/v1/admin/reward_qr_batches/#{target.id}/download", headers: as(user)
    end

    it "gives one short-lived signed link (audited), then refuses; the file is deleted once the link has run out" do
      download(marketing)
      expect(response).to have_http_status(:ok)
      expect(response.headers["Cache-Control"]).to include("no-store")
      body = response.parsed_body
      expect(body).to include("filename" => "current-guam-qr-cards-#{batch.public_reference.downcase}.pdf",
                              "content_type" => "application/pdf", "expires_in" => 60)
      signed = storage.presigned_gets.sole
      expect(signed).to include(key: batch.reload.print_storage_key, expires_in: 60)
      expect(body["download_url"]).to eq(signed[:url])
      expect(body.dig("reward_qr_batch", "print_status")).to eq("downloaded")
      expect(body.dig("reward_qr_batch", "print_downloaded_by")).to eq(marketing.full_name)

      audit = AuditLog.find_by!(action: "reward_qr_batch.file_downloaded", target_id: batch.id.to_s)
      expect(audit.actor_staff_user_id).to eq(marketing.id)
      expect(audit.metadata_json).to include("print_format" => "pdf", "codes_count" => 3)
      expect(audit.metadata_json.to_json).not_to include(batch.print_storage_key)

      download(staff("super_admin"))
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("reward_qr_file_already_downloaded")
      expect(storage.presigned_gets.size).to eq(1)
      expect(AuditLog.where(action: "reward_qr_batch.file_downloaded", target_id: batch.id.to_s).count).to eq(1)

      expect(RewardQrPrintPurgeJob).to have_been_enqueued
      key = batch.print_storage_key
      expect(RewardQrPrintFile.purge_due!(now: 1.minute.from_now)).to eq(0)
      expect(storage.objects).to have_key(key)
      expect(RewardQrPrintFile.purge_due!(now: 4.minutes.from_now)).to eq(1)
      expect(storage.objects).to be_empty
      expect(batch.reload).to have_attributes(print_status: "downloaded", print_storage_key: nil)
      expect(batch.print_deleted_at).to be_present
    end

    it "deletes a file nobody downloaded after 24 hours" do
      key = batch.print_storage_key
      travel 25.hours do
        download(marketing)
        expect(response).to have_http_status(:conflict)
        expect(response.parsed_body["code"]).to eq("reward_qr_file_deleted")
        RewardQrPrintPurgeJob.perform_now
      end
      expect(storage.objects).not_to have_key(key)
      expect(batch.reload).to have_attributes(print_status: "deleted", print_storage_key: nil)
      # The codes stay valid: only the file is gone.
      expect(batch.reward_qr_codes.count).to eq(3)
    end

    it "deletes the file when the batch is voided, and refuses its download" do
      key = batch.print_storage_key
      post "/api/v1/admin/reward_qr_batches/#{batch.id}/void", headers: as(marketing)
      expect(RewardQrPrintPurgeJob).to have_been_enqueued
      download(marketing)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("reward_qr_batch_void")
      perform_enqueued_jobs(only: RewardQrPrintPurgeJob)
      expect(storage.objects).not_to have_key(key)
      expect(batch.reload.print_status).to eq("deleted")
    end

    it "409s while the file is still being made" do
      create_batch(marketing)
      download(marketing, RewardQrBatch.last)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body["code"]).to eq("reward_qr_file_not_ready")
    end

    it "uses nothing up when the link can't be signed" do
      allow(PrivateDocumentStorage).to receive(:presign_get).and_raise(PrivateDocumentStorage::StorageUnavailableError, "down")
      download(marketing)
      expect(response).to have_http_status(:service_unavailable)
      expect(batch.reload.print_status).to eq("ready")
      expect(AuditLog.where(action: "reward_qr_batch.file_downloaded", target_id: batch.id.to_s)).to be_empty
    end

    it "403s view-only staff, who can still see the list; read-only staff can't see it at all" do
      viewer = staff_with_roles!(custom_role!("QR viewer", "current.qr_batches" => "view"))
      download(viewer)
      expect(response).to have_http_status(:forbidden)
      expect(batch.reload.print_status).to eq("ready")
      get "/api/v1/admin/reward_qr_batches", headers: as(viewer)
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body["can_manage"]).to be(false)

      get "/api/v1/admin/reward_qr_batches", headers: as(staff_with_roles!("read-only"))
      expect(response).to have_http_status(:forbidden)
    end

    it "doesn't use up the download when the file is missing from the bucket: the batch is marked failed" do
      storage.objects.delete(batch.print_storage_key)
      download(marketing)
      expect(response).to have_http_status(:conflict)
      expect(response.parsed_body).to include("code" => "reward_qr_file_missing")
      expect(response.parsed_body["message"]).to include("nothing was downloaded")
      expect(batch.reload).to have_attributes(print_status: "failed", print_storage_key: nil, print_downloaded_at: nil)
      expect(storage.presigned_gets).to be_empty
      expect(AuditLog.where(action: "reward_qr_batch.file_downloaded", target_id: batch.id.to_s)).to be_empty
    end

    it "answers 200 for a committed download even if the follow-up purge can't be queued" do
      batch
      allow(RewardQrPrintPurgeJob).to receive(:set).and_raise(ActiveRecord::ConnectionNotEstablished, "queue down")
      download(marketing)
      expect(response).to have_http_status(:ok)
      expect(batch.reload.print_status).to eq("downloaded")
    end

    it "deletes a downloaded file at once when the batch is voided" do
      download(marketing)
      key = batch.reload.print_storage_key
      post "/api/v1/admin/reward_qr_batches/#{batch.id}/void", headers: as(marketing)
      perform_enqueued_jobs(only: RewardQrPrintPurgeJob)
      expect(storage.objects).not_to have_key(key)
      expect(batch.reload).to have_attributes(print_status: "downloaded", print_storage_key: nil)
    end
  end

  describe "proof card" do
    let(:marketing) { staff("marketing") }

    def proof(user, overrides = {})
      params = { reward_qr_batch: { brand_id: brand.id, points_value: 15, expires_on: expires_on }.merge(overrides) }
      post "/api/v1/admin/reward_qr_batches/proof", params: params.to_json, headers: as(user)
    end

    it "returns one sample card that can't be claimed, and saves nothing" do
      marketing
      # Counted as a change: race specs commit audit rows that no spec can delete.
      expect { proof(marketing) }.not_to change(AuditLog, :count)
      expect(response).to have_http_status(:ok)
      expect(response.headers["Cache-Control"]).to include("no-store")
      pdf = Base64.strict_decode64(response.parsed_body.dig("pdf", "base64"))
      text = pdf_text(pdf)
      expect(text).to include("+15 points", "Spec Lager", RewardQrCardPdfBuilder::SAMPLE_DISPLAY_CODE, "SAMPLE CARD")
      expect(tokens_in(pdf)).to be_empty
      expect(RewardQrToken.normalize(RewardQrCardPdfBuilder::SAMPLE_DISPLAY_CODE)).to be_nil
      expect(RewardQrToken.normalize("SAMPLE")).to be_nil
      expect(RewardQrBatch.count + RewardQrCode.count).to eq(0)
    end

    it "422s a tobacco brand or bad points, and 403s read-only staff" do
      proof(marketing, brand_id: tobacco_brand.id)
      expect(response).to have_http_status(:unprocessable_content)
      proof(marketing, points_value: 0)
      expect(response).to have_http_status(:unprocessable_content)
      proof(staff_with_roles!("read-only"))
      expect(response).to have_http_status(:forbidden)
    end
  end

  describe "note and last day" do
    let(:marketing) { staff("marketing") }

    def patch_note(user, batch, note)
      patch "/api/v1/admin/reward_qr_batches/#{batch.id}", params: { reward_qr_batch: { note: note } }.to_json, headers: as(user)
    end

    def extend_to(user, batch, date)
      post "/api/v1/admin/reward_qr_batches/#{batch.id}/extend_last_day", params: { expires_on: date.iso8601 }.to_json,
                                                                          headers: as(user)
    end

    it "changes nothing (and audits nothing) when no note is sent or the note is the same" do
      batch, = create_qr_batch!(brand: brand)
      batch.update!(note: "Harmon warehouse")
      patch "/api/v1/admin/reward_qr_batches/#{batch.id}", params: { reward_qr_batch: { label: "x" } }.to_json, headers: as(marketing)
      expect(response).to have_http_status(:ok)
      patch_note(marketing, batch, " Harmon warehouse ")
      expect(batch.reload.note).to eq("Harmon warehouse")
      expect(AuditLog.where(action: "reward_qr_batch.note_updated", target_id: batch.id.to_s)).to be_empty
    end

    it "saves where the batch went (audited), and clears it" do
      batch, = create_qr_batch!(brand: brand)
      patch_note(marketing, batch, "  Harmon warehouse, pallet 3  ")
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("reward_qr_batch", "note")).to eq("Harmon warehouse, pallet 3")
      patch_note(marketing, batch, "Harmon warehouse, pallet 3")
      patch_note(marketing, batch, "")
      expect(batch.reload.note).to be_nil
      audits = AuditLog.where(action: "reward_qr_batch.note_updated", target_id: batch.id.to_s).order(:id)
      expect(audits.map { |a| a.metadata_json["cleared"] }).to eq([ false, true ])

      patch_note(marketing, batch, "x" * 501)
      expect(response).to have_http_status(:unprocessable_content)
      patch_note(staff_with_roles!("read-only"), batch, "nope")
      expect(response).to have_http_status(:forbidden)
    end

    it "moves the last day later (audited), so an expired batch's cards work again; never earlier or past two years" do
      batch, tokens = create_qr_batch!(brand: brand, expires_at: 1.day.from_now)
      guam_today = Time.current.in_time_zone("Pacific/Guam").to_date
      travel 3.days do
        expect { RewardQrClaim.call(account: create_active_member!(demo_phone(1)), raw_code: tokens[0]) }
          .to raise_error(RewardClaimError) { |e| expect(e.status).to eq(:gone) }

        extend_to(marketing, batch, guam_today + 60)
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body.dig("reward_qr_batch", "expires_on")).to eq((guam_today + 60).iso8601)
        expect(response.parsed_body.dig("reward_qr_batch", "status")).to eq("active")
        result = RewardQrClaim.call(account: create_active_member!(demo_phone(2)), raw_code: tokens[1])
        expect(result.points_earned).to eq(25)
      end
      audit = AuditLog.find_by!(action: "reward_qr_batch.extended", target_id: batch.id.to_s)
      expect(audit.metadata_json["to"]).to eq((guam_today + 60).in_time_zone("Pacific/Guam").end_of_day.utc.iso8601)

      extend_to(marketing, batch, guam_today + 30)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("after the current last day")
      extend_to(marketing, batch, guam_today + 800)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("two years")

      extend_to(marketing, batch, guam_today - 1)
      expect(response).to have_http_status(:unprocessable_content)
      extend_to(staff_with_roles!("read-only"), batch, guam_today + 90)
      expect(response).to have_http_status(:forbidden)

      RewardQrBatchVoider.call(batch: batch, staff_user: marketing)
      extend_to(marketing, batch, guam_today + 90)
      expect(response).to have_http_status(:unprocessable_content)
      expect(AuditLog.where(action: "reward_qr_batch.extended", target_id: batch.id.to_s).count).to eq(1)
    end

    it "saves the last day the screen offers as the latest (two years after the batch was made, Guam time)" do
      batch, = create_qr_batch!(brand: brand)
      get "/api/v1/admin/reward_qr_batches", headers: as(marketing)
      latest = response.parsed_body["reward_qr_batches"].sole["latest_expires_on"]
      expect(latest).to eq((batch.created_at + 2.years).in_time_zone("Pacific/Guam").to_date.iso8601)

      extend_to(marketing, batch, Date.iso8601(latest))
      expect(response).to have_http_status(:ok)
      expect(response.parsed_body.dig("reward_qr_batch", "expires_on")).to eq(latest)
      extend_to(marketing, batch, Date.iso8601(latest) + 1)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include(Date.iso8601(latest).strftime("%b %-d, %Y"))
    end

    it "refuses more time for a batch whose card file failed or was deleted unused (nobody has its cards)" do
      %w[failed deleted].each do |status|
        batch, = create_qr_batch!(brand: brand)
        batch.update_columns(print_status: status)
        extend_to(marketing, batch, Time.current.in_time_zone("Pacific/Guam").to_date + 90)
        expect(response).to have_http_status(:unprocessable_content), status
        expect(response.parsed_body["message"]).to include("Nobody has this batch's cards")
      end
    end

    it "keeps a claimed card claimed after more time: another member still gets 409" do
      batch, tokens = create_qr_batch!(brand: brand)
      RewardQrClaim.call(account: create_active_member!(demo_phone(1)), raw_code: tokens[0])
      extend_to(marketing, batch, Time.current.in_time_zone("Pacific/Guam").to_date + 120)
      expect(response).to have_http_status(:ok)

      other = create_active_member!(demo_phone(2))
      post "/api/v1/rewards/claims", params: { code: tokens[0] }.to_json,
                                     headers: bearer(member_access_token(other)).merge("Content-Type" => "application/json")
      expect(response).to have_http_status(:conflict)
    end
  end

  describe "index and void" do
    let(:super_admin) { staff("super_admin") }

    it "lists batches with claim pace and only non-tobacco eligible brands" do
      tobacco_brand
      batch, tokens = create_qr_batch!(brand: brand)
      travel_to(10.days.ago) { RewardQrClaim.call(account: create_active_member!(demo_phone(2)), raw_code: tokens[1]) }
      RewardQrClaim.call(account: create_active_member!(demo_phone(1)), raw_code: tokens[0])

      get "/api/v1/admin/reward_qr_batches", headers: as(super_admin)
      expect(response).to have_http_status(:ok)
      row = response.parsed_body["reward_qr_batches"].sole
      expect(row).to include("id" => batch.id, "claimed_count" => 2, "codes_count" => 3, "status" => "active",
                             "points_issued" => 50, "claims_last_7_days" => 1, "print_status" => "downloaded")
      expect(Time.iso8601(row["last_claimed_at"])).to be_within(1.minute).of(Time.current)
      expect(response.parsed_body.dig("limits", "codes_count")).to eq("min" => 1, "max" => 5_000)
      eligible = response.parsed_body["eligible_brands"].map { |b| b["slug"] }
      expect(eligible).to include("spec-lager")
      expect(eligible).not_to include("spec-tobacco-co")
      expect(Brand.where(slug: eligible).joins(:brand_category).where(brand_categories: { slug: "tobacco" })).to be_empty
    end

    it "voids a batch once (audited), after which its cards answer 410" do
      batch, tokens = create_qr_batch!(brand: brand)
      2.times do
        post "/api/v1/admin/reward_qr_batches/#{batch.id}/void", headers: as(super_admin)
        expect(response).to have_http_status(:ok)
        expect(response.parsed_body.dig("reward_qr_batch", "status")).to eq("void")
      end
      expect(AuditLog.where(action: "reward_qr_batch.voided", target_id: batch.id.to_s).count).to eq(1)

      expect { RewardQrClaim.call(account: create_active_member!(demo_phone(2)), raw_code: tokens[1]) }
        .to raise_error(RewardClaimError) { |e| expect(e.status).to eq(:gone) }
    end
  end

  describe "brands referenced by a batch" do
    let(:super_admin) { staff("super_admin") }

    it "422s moving the brand into tobacco and refuses deleting it" do
      create_qr_batch!(brand: brand)
      patch "/api/v1/admin/brands/#{brand.id}", params: { brand: { brand_category_id: reward_category("tobacco").id } }.to_json,
                                                headers: as(super_admin)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["message"]).to include("tobacco")
      expect(brand.reload.brand_category.slug).to eq("beer")

      delete "/api/v1/admin/brands/#{brand.id}", headers: as(super_admin)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("brand_in_use")
      expect(Brand.exists?(brand.id)).to be(true)
    end

    it "maps a batch that appears after the restrict check (the FK refuses the DELETE) to the same 422" do
      batch, = create_qr_batch!(brand: brand)
      # Skip the restrict_with_error check, as if the batch committed between that check and the
      # DELETE: the raw DELETE hits the database foreign key, which raises InvalidForeignKey.
      allow_any_instance_of(Brand).to receive(:destroy!) { |b| Brand.where(id: b.id).delete_all }

      delete "/api/v1/admin/brands/#{brand.id}", headers: as(super_admin)
      expect(response).to have_http_status(:unprocessable_content)
      expect(response.parsed_body["code"]).to eq("brand_in_use")
      expect(Brand.exists?(brand.id)).to be(true)
      expect(RewardQrBatch.exists?(batch.id)).to be(true)
      expect(AuditLog.where(action: "brand.deleted", target_id: brand.id.to_s)).to be_empty
    end

    it "keeps an unrelated foreign-key failure distinct (not brand_in_use)" do
      allow_any_instance_of(Brand).to receive(:destroy!)
        .and_raise(ActiveRecord::InvalidForeignKey, 'violates foreign key constraint "fk_other" on table "some_other_table"')

      expect { delete "/api/v1/admin/brands/#{brand.id}", headers: as(super_admin) }
        .to raise_error(ActiveRecord::InvalidForeignKey, /some_other_table/)
    end

    it "still deletes a brand that has no batch" do
      other = reward_brand(slug: "spec-unbatched")
      delete "/api/v1/admin/brands/#{other.id}", headers: as(super_admin)
      expect(response).to have_http_status(:ok)
      expect(Brand.exists?(other.id)).to be(false)
    end
  end
end
