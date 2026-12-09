namespace :consumer do
  desc "Prune revoked/expired Rewards sessions, old OTP challenges and idle per-number guards (production-safe)"
  task prune_auth_records: :environment do
    result = ConsumerAuthRetentionJob.perform_now
    puts "Consumer auth retention complete: sessions=#{result[:sessions]} " \
         "otp_challenges=#{result[:otp_challenges]} phone_guards=#{result[:phone_guards]}"
  end
end
