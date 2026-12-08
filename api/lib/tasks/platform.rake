namespace :platform do
  desc "Idempotently initialize the singleton platform_runtime_markers row for the active environment"
  task init_marker: :environment do
    target_env = ENV["PLATFORM_MODE"].to_s.strip.presence || Rails.env.to_s
    marker = PlatformRuntimeMarker.ensure!(target_env)
    puts "platform_runtime_markers verified: platform_environment=#{marker.platform_environment}"
  end

  desc "Verify PlatformMode configuration and database marker"
  task verify_mode: :environment do
    mode = PlatformMode.verify!
    puts "PlatformMode verified: #{mode}"
  end
end
