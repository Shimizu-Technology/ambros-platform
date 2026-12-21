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
    ConsumerAccount.create!(phone_e164: phone, email: email, status: "active", age_verified_at: at,
                            exclusion_attested_at: at, residency_attested_at: at, phone_verified_at: phone && at,
                            email_verified_at: email && at)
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
