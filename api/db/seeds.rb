# Synthetic, non-PII structural fixtures for local development and CI (QA-04, QA-05).
# Real business content is loaded via private S3 seed bundles or the admin portal — never committed to git.

target_environment = ENV["PLATFORM_MODE"].to_s.strip.presence || Rails.env.to_s
PlatformRuntimeMarker.ensure!(target_environment)
