require "io/console"

namespace :rewards do
  desc "Write a synthetic rewards export to stdout"
  task :fixture, [ :count ] => :environment do |_, args|
    RewardImport::Fixture.write($stdout, count: Integer(args[:count] || "10"))
  end

  def run_rewards_import
    token = $stdin.tty? ? $stdin.getpass("Owner staff token: ") : $stdin.gets
    RewardImport.with_report(token: token.to_s.strip, path: ENV.fetch("REPORT"), dry_run: ENV["DRY_RUN"] != "0") do |service|
      puts JSON.generate(yield(service))
    end
  rescue ClerkStaffJwtVerifier::VerificationError, RewardImport::Forbidden
    abort "A verified active Owner session is required. Check two-step sign-in."
  end

  desc "Reconcile a legacy vendor export (preview unless DRY_RUN=0)"
  task :import, [ :path, :mapping ] => :environment do |_, args|
    run_rewards_import do |service|
      service.import(path: args.fetch(:path), mapping: args[:mapping] || RewardImport::Export::MAPPING,
                     apply_deltas: ENV["APPLY_DELTAS"] == "1")
    end
  end

  desc "Reverse a Rewards opening batch and its corrections (preview unless DRY_RUN=0)"
  task :rollback, [ :batch_id ] => :environment do |_, args|
    run_rewards_import { |service| service.rollback(batch_id: args.fetch(:batch_id)) }
  end
end
