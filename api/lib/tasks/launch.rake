namespace :launch do
  desc "Read the private bucket's launch settings without changing objects or configuration"
  task verify_private_bucket: :environment do
    checks = PrivateDocumentStorage::S3Adapter.new.launch_checks
    checks.each { |name, passed| puts "#{passed ? 'PASS' : 'FAIL'} #{name}" }
    abort "Private bucket checks failed" unless checks.values.all?
  rescue PrivateDocumentStorage::ConfigurationError, Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
    abort "FAIL Unable to verify private bucket (#{e.class})"
  end
end
