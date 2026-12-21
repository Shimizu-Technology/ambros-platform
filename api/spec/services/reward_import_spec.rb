require "rails_helper"
require "csv"
require "tempfile"
require "rake"

RSpec.describe RewardImport do
  let!(:owner) { staff_with_roles!("owner") }
  let(:token) { build_staff_jwt(sub: owner.clerk_user_id, mfa: true) }
  let(:mapping) { YAML.safe_load_file(RewardImport::Export::MAPPING) }
  let(:file) { Tempfile.new("rewards") }
  let(:at) { "2024-01-01T12:00:00+10:00" }
  let(:row) do
    { member_id: "demo-1", first_name: "Demo", last_name: "Member", phone: demo_phone(3),
      email: "demo@example.test", balance: 42, lifetime: 120, joined: "2024-01-01", activity: at,
      sms_consent: "yes", sms_at: at, sms_text: "Send me synthetic text offers.",
      email_consent: "no", email_at: at, status: "active", attested_at: at }
  end

  before { configure_test_clerk_jwks! }
  after { file.close! }

  def write_rows(*rows)
    columns = mapping.fetch("columns")
    CSV.open(file.path, "w") do |csv|
      csv << columns.values
      rows.each { |data| csv << data.values_at(*columns.keys.map(&:to_sym)) }
    end
  end

  def service(**options)
    @output = StringIO.new
    described_class.new(token: token, output: @output, **options)
  end

  def apply(data = row, **options)
    write_rows(data)
    service(dry_run: false).import(path: file.path, **options)
  end

  def account(phone: row[:phone], email: row[:email])
    verified = Time.iso8601(at) - 1.day
    ConsumerAccount.create!(phone_e164: phone, email: email, status: "active", age_verified_at: at,
                            exclusion_attested_at: at, residency_attested_at: at, phone_verified_at: phone && verified,
                            email_verified_at: email && verified)
  end

  def native_points(member, amount)
    RewardLedgerEntry.create!(consumer_account: member, entry_kind: "staff_adjustment", reason: "Correction",
                              adjustment_reason: "correction", adjustment_note: "Synthetic correction",
                              adjusted_by_staff_user: owner, delta_points: amount, idempotency_key: SecureRandom.uuid)
  end

  it "previews without persistent writes, including audit, and reports errors without contacts" do
    write_rows(row, row.merge(member_id: "bad", phone: "invalid", email: nil),
               row.merge(member_id: "empty", phone: demo_phone(4), email: nil, balance: "-2"))
    counts = -> { [ ConsumerAccount, RewardLedgerEntry, RewardImportMember, ConsentEvent, AuditLog ].map(&:count) }
    expect { @summary = service.import(path: file.path) }.not_to change(&counts)
    expect(@summary).to include(new_members: 1, rejected: 2, credit: 42, ledger_after: 0)
    expect(@output.string).to include("invalid phone", "invalid balance")
    expect(@output.string).not_to include(row[:phone], row[:email])
  end

  it "warns in the dry run only for phone-only rows outside the sign-in calling codes" do
    stub_env("OTP_PHONE_COUNTRY_CODES" => "1670")
    phone_only = row.merge(email: nil, email_at: nil)
    write_rows(phone_only, row.merge(member_id: "both", phone: demo_phone(4)),
               phone_only.merge(member_id: "served", phone: demo_phone(5).sub("+1671", "+1670")))
    expect(service.import(path: file.path)).to include(new_members: 3, credit: 126, unsupported_phone_only: 1)
    warnings = CSV.parse(@output.string, headers: true)["warning"]
    expect(warnings).to eq([ "phone country not supported for sign-in", nil, nil ])
    expect(@output.string).not_to include(row[:phone], row[:email])
  end

  it "requires an active verified Owner and honors the MFA switch even on a preview" do
    [ staff_with_roles!("hr"), staff_with_roles!("owner", deactivated: true) ].each do |staff|
      expect { service(token: build_staff_jwt(sub: staff.clerk_user_id)) }.to raise_error(RewardImport::Forbidden)
    end
    expect { service(token: "invalid") }.to raise_error(ClerkStaffJwtVerifier::VerificationError)
    require_staff_mfa!
    expect { service(token: build_staff_jwt(sub: owner.clerk_user_id)) }.to raise_error(RewardImport::Forbidden)
    expect { service }.not_to raise_error
  end

  it "matches normalized phone and email without replacing contacts or granting consent for another address" do
    first = account
    second = account(phone: nil, email: "second@example.test")
    write_rows(row.merge(phone: "(671) 555-#{demo_phone(3).last(4)}", email: "other@example.test"),
               row.merge(member_id: "demo-2", email: " Second@Example.Test ", phone: nil, sms_consent: nil, sms_at: nil))
    expect(service(dry_run: false).import(path: file.path)).to include(matched: 2, credit: 84, ledger_after: 84)
    expect(first.reload.email).to eq(row[:email])
    expect(ConsentEvent.where(consumer_account_id: first.id).pluck(:channel)).to eq([ "sms" ])
    expect(RewardLedgerEntry.balance_for(second.id)).to eq(42)
  end

  def expect_pending_conflict(phone:, email:)
    pending = ConsumerAccount.create!(phone_e164: phone, email: email, status: "pending_verification",
                                      age_verified_at: at, exclusion_attested_at: at, residency_attested_at: at)
    original = pending.attributes
    write_rows(row)
    [ true, false ].each do |dry_run|
      summary = service(dry_run: dry_run).import(path: file.path)
      expect(summary).to include(conflicts: 1, matched: 0, new_members: 0, credit: 0, reasons: { "pending signup" => 1 })
      expect(CSV.parse(@output.string, headers: true).first["reason"]).to eq("pending signup")
    end
    expect(ConsumerAccount.sole.attributes).to eq(original)
    expect(RewardImportMember.count).to eq(0)
    expect(RewardLedgerEntry.count).to eq(0)
    expect(ConsentEvent.count).to eq(0)
  end

  it "holds an unlinked pending signup with the exported phone and a different unverified email" do
    expect_pending_conflict(phone: row[:phone], email: "unverified@example.test")
  end

  it "holds an unlinked pending signup with only the exported email when the row also has a phone" do
    expect_pending_conflict(phone: nil, email: row[:email])
  end

  it "holds split phone/email matches, shared addresses and duplicate rows" do
    account
    account(phone: demo_phone(4), email: "other@example.test")
    expect(apply(row.merge(email: "other@example.test"))).to include(conflicts: 1)
    account(phone: demo_phone(5))
    expect(apply).to include(conflicts: 1)
    write_rows(row, row.merge(member_id: "different", email: nil, email_at: nil))
    expect(service(dry_run: false).import(path: file.path)).to include(conflicts: 2)
    expect(RewardLedgerEntry.count).to eq(0)
  end

  it "holds both rows when distinct contact keys reach the same account" do
    account
    write_rows(row.merge(email: nil, email_at: nil),
               row.merge(member_id: "demo-2", phone: nil, sms_consent: nil, sms_at: nil))
    expect(service.import(path: file.path)).to include(conflicts: 2, credit: 0)
    expect(service(dry_run: false).import(path: file.path)).to include(conflicts: 2, credit: 0)
  end

  it "requires evidence for new accounts, leaves them pending and preserves exact consent records once" do
    expect(apply(row.merge(attested_at: nil))).to include(rejected: 1)
    expect(apply(row.merge(sms_at: nil))).to include(rejected: 1)
    expect(apply(row.merge(sms_text: nil))).to include(rejected: 1)
    summary = apply
    expect(summary).to include(new_members: 1, input_points: 42, imported_after: 42, difference: 0)
    expect(apply).to include(matched: 1, credit: 0)
    member = ConsumerAccount.sole
    expect(member).to be_pending_verification
    expect(member.sms_consent_at).to eq(Time.iso8601(at))
    expect(member).not_to be_email_marketing_opt_in
    expect(ConsentEvent.order(:channel).pluck(:channel, :action, :source, :occurred_at)).to eq(
      [ [ "email", "opt_out", "legacy_import", Time.iso8601(at) ], [ "sms", "opt_in", "legacy_import", Time.iso8601(at) ] ]
    )
    expect(ConsentEvent.find_by!(channel: "sms").contact_hmac).to eq(ConsentEvent.contact_hmac("sms", row[:phone]))
    expect(RewardLedgerEntry.sole).to have_attributes(entry_kind: "legacy_opening_balance", legacy_member_id: "demo-1",
                                                     import_batch_id: summary[:run_id], delta_points: 42)
    expect(AuditLog.where(action: "reward_import.import", target_id: summary[:run_id]).sole.actor_staff_user_id).to eq(owner.id)
  end

  it "keeps local suppressions and preserves explicit email consent" do
    member = account
    ConsentRecorder.opt_out!(account: member, channel: "sms", source: "preferences", at: 5.years.ago)
    apply(row.merge(email_consent: "yes", email_text: "Send me synthetic offers."))
    expect(member.reload).not_to be_sms_marketing_opt_in
    expect(member.email_consent_at).to eq(Time.iso8601(at))
    expect(ConsentEvent.find_by!(channel: "email")).to have_attributes(action: "opt_in", source: "legacy_import")
  end

  it "keeps a zero opening identity and requires explicit corrections independently of native points" do
    member = account
    native_points(member, 8)
    expect(apply(row.merge(balance: 0))).to include(credit: 0, ledger_after: 8)
    expect(apply).to include(credit: 0, pending_deltas: 1, difference: 42)
    expect(apply(row, apply_deltas: true)).to include(credit: 42, ledger_after: 50, difference: 0)
    expect(apply(row, apply_deltas: true)).to include(credit: 0)
    expect(apply(row.merge(balance: 10), apply_deltas: true)).to include(credit: -32, ledger_after: 18)
    expect(apply(row.merge(phone: demo_phone(8), email: "moved@example.test"))).to include(conflicts: 1)
    expect(RewardLedgerEntry.where(entry_kind: "legacy_adjustment").pluck(:delta_points)).to match_array([ 42, -32 ])
  end

  it "previews then reverses exactly once, reporting activity and retaining ordinary points and accounts" do
    batch = apply.fetch(:run_id)
    apply(row.merge(balance: 50), apply_deltas: true)
    member = ConsumerAccount.sole
    native_points(member, 5)
    expect(service.rollback(batch_id: batch)).to include(credit: -50, ledger_after: 55, active_since: 1)
    expect(service(dry_run: false).rollback(batch_id: batch)).to include(credit: -50, ledger_after: 5)
    expect(service(dry_run: false).rollback(batch_id: batch)).to include(credit: 0)
    expect(apply(row, apply_deltas: true)).to include(conflicts: 1)
    expect(ConsumerAccount.sole).to eq(member)
    expect(RewardLedgerEntry.where(entry_kind: "legacy_reversal").sole.delta_points).to eq(-50)
    expect(AuditLog.where(action: "reward_import.rollback", target_id: batch).count).to eq(2)
  end

  it "holds spent points for review instead of overdrawing" do
    batch = apply.fetch(:run_id)
    native_points(ConsumerAccount.sole, -10)
    expect(service(dry_run: false).rollback(batch_id: batch)).to include(conflicts: 1, credit: 0, ledger_after: 32)
  end

  it "accepts remapped headers and refuses incomplete files before posting" do
    write_rows(row)
    mapping["columns"]["balance"] = "Available"
    Tempfile.create("columns") do |yaml|
      File.write(yaml.path, mapping.to_yaml)
      expect { service(dry_run: false).import(path: file.path, mapping: yaml.path) }.to raise_error(ArgumentError, /headers/)
      expect(AuditLog.where(action: "reward_import.import.started")).to be_empty
      write_rows(row)
      expect(service.import(path: file.path, mapping: yaml.path)).to include(credit: 42)
    end
  end

  it "keeps zero-point members with no consent through pending signup retention" do
    apply(row.merge(balance: 0, sms_consent: nil, sms_at: nil, email_consent: nil, email_at: nil))
    expect(ConsentEvent.count).to eq(0)
    expect(ConsumerAuthRetentionJob.perform_now(now: 2.days.from_now)).to include(pending_accounts: 0)
    expect(apply).to include(pending_deltas: 1, credit: 0)
  end

  it "runs the Rake tasks with private reports, preview by default and explicit apply" do
    Rake.with_application do
      load Rails.root.join("lib/tasks/rewards_import.rake")
      Rake::Task.define_task(:environment)
      allow($stdin).to receive(:tty?).and_return(false)
      allow($stdin).to receive(:gets).and_return(token)
      Dir.mktmpdir do |dir|
        write_rows(row)
        report = File.join(dir, "preview.csv")
        stub_env("REPORT" => report, "DRY_RUN" => nil)
        task = Rake::Task["rewards:import"]
        expect { task.invoke(file.path) }.to output(/"dry_run":true/).to_stdout
        expect(File.stat(report).mode & 0o777).to eq(0o600)
        expect(RewardLedgerEntry.count).to eq(0)
        task.reenable
        ENV["REPORT"] = File.join(dir, "apply.csv")
        ENV["DRY_RUN"] = "0"
        expect { task.invoke(file.path) }.to output(/"credit":42/).to_stdout
        batch = CSV.read(ENV.fetch("REPORT"), headers: true).first["batch_id"]
        ENV["REPORT"] = File.join(dir, "reverse.csv")
        expect { Rake::Task["rewards:rollback"].invoke(batch) }.to output(/"credit":-42/).to_stdout
        expect(RewardLedgerEntry.sum(:delta_points)).to eq(0)
      end
    end
  end

  def another(index)
    row.merge(member_id: "second-#{index}", email: "member#{index}@example.test", phone: nil,
              sms_consent: nil, sms_at: nil, sms_text: nil)
  end

  def mapped_preview
    Tempfile.create("mapping") do |yaml|
      File.write(yaml.path, mapping.to_yaml)
      service.import(path: file.path, mapping: yaml.path)
    end
  end

  it "holds a repeated canonical address even when the phones differ" do
    write_rows(row, row.merge(member_id: "other", phone: demo_phone(4), email: "  DEMO@Example.Test "))
    expect(service(dry_run: false).import(path: file.path)).to include(conflicts: 2, credit: 0)
    expect(ConsumerAccount.count).to eq(0)
  end

  it "holds both occurrences of a member ID across the chunk boundary" do
    write_rows(row, *Array.new(249) { |i| another(i) }, another(250).merge(member_id: row[:member_id]))
    expect(service.import(path: file.path)).to include(conflicts: 2, new_members: 249)
    records = CSV.parse(@output.string, headers: true)
    expect(records.values_at(0, 250).map { |record| record["result"] }).to eq(%w[conflicts conflicts])
  end

  it "rejects malformed rows without letting their contacts block a valid row" do
    write_rows(row, row.merge(activity: 1.day.from_now.iso8601), row.merge(sms_at: "2024-01-01T12:00:00"),
               row.merge(joined: "2024-02-31"), row.merge(status: "closed"), row.merge(balance: "2147483648"),
               row.merge(lifetime: "invalid"), row.merge(expires_on: "2026-13-14"))
    File.open(file.path, "a") { |io| io.puts("too,few,cells") }
    result = service(dry_run: false).import(path: file.path)
    expect(result).to include(conflicts: 0, new_members: 1, rejected: 8, credit: 42, input_points: 294)
    expect(result[:reasons]).to include("column count" => 1, "invalid balance" => 1, "inactive status" => 1,
                                        "future activity" => 1, "invalid sms_at" => 1, "invalid lifetime" => 1)
    expect(RewardLedgerEntry.sole.delta_points).to eq(42)
  end

  it "allows omitted and null optional mappings and absent or blank reference values" do
    account
    minimal = row.merge(sms_consent: "no", joined: nil, lifetime: nil)
    write_rows(minimal)
    expect(mapped_preview).to include(matched: 1, rejected: 0)
    mapping["columns"].except!(*RewardImport::Export::OPTIONAL)
    write_rows(minimal)
    mapping["columns"]["attested_at"] = nil
    expect(mapped_preview).to include(matched: 1, rejected: 0)
    expect(service.import(path: file.path)).to include(matched: 1)
    mapping["columns"]["member_id"] = nil
    expect { mapped_preview }.to raise_error(ArgumentError, /mapping/)
  end

  it "rejects missing affirmative evidence even with optional columns unmapped" do
    mapping["columns"].delete("sms_text")
    write_rows(row)
    expect(mapped_preview).to include(rejected: 1, credit: 0)
  end

  it "requires a fractional policy and uses exact decimal arithmetic for floor and half-up rounding" do
    write_rows(row.merge(balance: "4.5"), another(1).merge(balance: "2.49999999999999999"))
    mapping.delete("fractional_points")
    expect(mapped_preview).to include(rejected: 2, credit: 0)
    mapping["fractional_points"] = "floor"
    expect(mapped_preview).to include(credit: 6)
    mapping["fractional_points"] = "round"
    expect(mapped_preview).to include(credit: 7)
    write_rows(row.merge(balance: "2147483647.5"))
    expect(mapped_preview).to include(rejected: 1, input_points: 0)
    mapping["fractional_points"] = "unknown"
    expect { mapped_preview }.to raise_error(ArgumentError, /fractional_points/)
  end

  it "reports and retains expiry references without expiring any credit" do
    today = Time.current.in_time_zone("Pacific/Guam").to_date
    dates = [ today - 1, today, today + 30, today + 31 ]
    write_rows(*dates.each_with_index.map { |date, i| another(i).merge(expires_on: date.iso8601) })
    result = service(dry_run: false).import(path: file.path)
    expect(result).to include(past_expiry: 1, near_expiry: 2, credit: 168, ledger_after: 168)
    expect(RewardImportMember.order(:id).pluck(:expires_on)).to eq(dates)
    expect(@output.string).to include(dates.first.iso8601)
  end

  it "counts offsetting mismatches and uses a stable keyed member hash in every report" do
    write_rows(row, another(1))
    service(dry_run: false).import(path: file.path)
    expected = OpenSSL::HMAC.hexdigest("SHA256", MarketingConsentKey.subkey(:import_report), row[:member_id])
    expect(@output.string).to include(expected)
    expect(@output.string).not_to include(row[:member_id])
    write_rows(row.merge(balance: 40), another(1).merge(balance: 44))
    expect(service.import(path: file.path)).to include(difference: 0, mismatched_rows: 2, abs_difference: 4)
    expect(@output.string).to include(expected)
  end

  it "refuses a QA demo role before creating a report and blocks app, public and symlink destinations" do
    qa = staff_with_roles!(custom_role!("QA demo", "ambros.announcements" => "manage", "admin.audit_logs" => "view"))
    Dir.mktmpdir do |dir|
      path = File.join(dir, "denied.csv")
      expect do
        described_class.with_report(token: build_staff_jwt(sub: qa.clerk_user_id), path: path) { raise "unexpected" }
      end.to raise_error(RewardImport::Forbidden)
      expect(File.exist?(path)).to be(false)
      File.symlink(Rails.root.join("tmp"), File.join(dir, "link"))
      [ Rails.root.join("tmp"), Rails.root.join("public"), File.join(dir, "public"), File.join(dir, "link") ].each do |parent|
        expect do
          described_class.with_report(token: token, path: File.join(parent, "unsafe.csv")) { raise "unexpected" }
        end.to raise_error(ArgumentError, /outside/)
      end
    end
  end

  it "persists phone and email reason counts without changing the operator summary" do
    account.update!(email_verified_at: nil)
    write_rows(row.merge(phone: "invalid"), another(1).merge(phone: "invalid"),
               another(2).merge(email: row[:email]))
    summary = service(dry_run: false).import(path: file.path)
    expect(summary).to include(rejected: 2, conflicts: 1, reasons: { "invalid phone" => 2, "unverified email match" => 1 })

    metadata = AuditLog.where(action: "reward_import.import", target_id: summary[:run_id]).sole.metadata_json
    expect(metadata).not_to have_key("reasons")
    expect(metadata.fetch("reason_counts")).to contain_exactly(
      { "reason" => "invalid phone", "count" => 2 },
      { "reason" => "unverified email match", "count" => 1 }
    )
    expect(metadata.to_json).not_to include(row[:phone], row[:email])
  end

  it "audits partial commits on interruption and resumes without crediting the first row twice" do
    write_rows(row, another(1))
    runner = service(dry_run: false)
    allow(runner).to receive(:post).and_wrap_original do |original, member, *args|
      raise IOError, "interrupted" if member.legacy_member_id == "second-1"

      original.call(member, *args)
    end
    expect { runner.import(path: file.path) }.to raise_error(IOError, "interrupted")
    failed = AuditLog.where(action: "reward_import.import.failed").sole
    expect(failed.metadata_json).to include("new_members" => 1, "credit" => 42, "ledger_after" => 42)
    expect(RewardImportMember.count).to eq(1)
    expect(service(dry_run: false).import(path: file.path)).to include(matched: 1, new_members: 1, credit: 42)
    expect(RewardLedgerEntry.sum(:delta_points)).to eq(84)
  end

  it "respects a newer verified Join even without a previous consent event" do
    member = account
    member.update!(phone_verified_at: 1.day.ago, email_verified_at: 1.day.ago)
    apply(row.merge(email_consent: "yes", email_text: "Demo email"))
    expect(member.reload).to have_attributes(sms_marketing_opt_in: false, email_marketing_opt_in: false)
    expect(ConsentEvent.count).to eq(0)
  end

  it "respects a newer email confirmation without opt-in after an earlier phone Join" do
    member = account
    member.update!(email_verified_at: Time.iso8601(at) + 1.day)
    expect(apply(row.merge(email_consent: "yes", email_text: "Demo email"))).to include(matched: 1, credit: 42)
    expect(member.reload).to have_attributes(email_marketing_opt_in: false, email_consent_at: nil,
                                             email_consent_version: nil, sms_marketing_opt_in: true)
    expect(ConsentEvent.where(channel: "email")).to be_empty
  end

  it "balances staff totals and shows all import entries in member history without source identifiers" do
    member = account
    native_points(member, 7)
    batch = apply.fetch(:run_id)
    apply(row.merge(balance: 47), apply_deltas: true)
    expect(AdminMemberHistory.new(member).summary("demo")).to include(points_balance: 54, points_earned: 42, points_adjusted: 12)
    service(dry_run: false).rollback(batch_id: batch)
    expect(AdminMemberHistory.new(member).summary("demo")).to include(points_balance: 7, points_earned: 42, points_adjusted: -35)
    history = MemberRewardsHistory.new(member).page.first
    expect(history.first(3).pluck(:kind)).to eq(%w[legacy_reversal legacy_adjustment legacy_opening_balance])
    expect(history.first(3).pluck(:title)).to eq([ "Opening balance reversed", "Opening balance correction", "Opening Rewards balance" ])
    expect(history.to_json).not_to include(batch, row[:member_id])
  end

  it "streams 20,000 synthetic rows in bounded query batches" do
    RewardImport::Fixture.write(file, count: 20_000)
    file.flush
    expect(CSV.open(file.path, headers: true) { |csv| csv.first["Phone"] }).to match(ConsumerPhone::RESERVED_DEMO_FORMAT)
    expect(CSV).not_to receive(:read)
    queries = 0
    counter = ->(*) { queries += 1 }
    File.open(File::NULL, "w") do |sink|
      runner = described_class.new(token: token, output: sink)
      ActiveSupport::Notifications.subscribed(counter, "sql.active_record") do
        expect(runner.import(path: file.path)).to include(new_members: 20_000, credit: 4_990_000, rejected: 0)
      end
    end
    expect(queries).to be < 500
  end
end
