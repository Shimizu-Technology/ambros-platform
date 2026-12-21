require "rails_helper"
require "rake"

RSpec.describe "launch:verify_private_bucket" do
  let(:client) { Aws::S3::Client.new(stub_responses: true) }
  let(:incoming) { { status: "Enabled", filter: { prefix: "incoming/" }, expiration: { days: 1 } } }
  let(:versions) { { status: "Enabled", filter: {}, noncurrent_version_expiration: { noncurrent_days: 1 } } }
  let(:rules) { [ incoming ] }
  let(:versioning) { {} }
  let(:block) do
    { block_public_acls: true, ignore_public_acls: true, block_public_policy: true, restrict_public_buckets: true }
  end

  around do |example|
    Rake.with_application do
      load Rails.root.join("lib/tasks/launch.rake")
      Rake::Task.define_task(:environment)
      example.run
    end
  end

  before do
    adapter = PrivateDocumentStorage::S3Adapter.new(env: { "AWS_S3_PRIVATE_BUCKET" => "test-private" })
    allow(PrivateDocumentStorage::S3Adapter).to receive(:new).and_return(adapter)
    allow(adapter).to receive(:client).and_return(client)
    client.stub_responses(:get_public_access_block, public_access_block_configuration: block)
    client.stub_responses(:get_bucket_encryption, server_side_encryption_configuration: {
      rules: [ { apply_server_side_encryption_by_default: { sse_algorithm: "AES256" } } ]
    })
    client.stub_responses(:get_bucket_versioning, versioning)
    client.stub_responses(:get_bucket_lifecycle_configuration, rules: rules)
  end

  def run_check
    Rake::Task["launch:verify_private_bucket"].invoke
  end

  it "only reads the four settings on the configured private bucket" do
    expect { run_check }.to output(/\A(PASS .+\n){4}\z/).to_stdout
    expect(client.api_requests.pluck(:operation_name)).to match_array(
      %i[get_public_access_block get_bucket_encryption get_bucket_versioning get_bucket_lifecycle_configuration]
    )
    expect(client.api_requests.pluck(:params)).to all(include(bucket: "test-private"))
  end

  context "with versioning enabled" do
    let(:versioning) { { status: "Enabled" } }
    let(:rules) { [ incoming, versions ] }

    it "accepts one-day expiry for all noncurrent versions" do
      expect { run_check }.to output(/PASS Version retention/).to_stdout
    end
  end

  context "with suspended versioning and incomplete rules" do
    let(:versioning) { { status: "Suspended" } }
    let(:rules) do
      [ incoming.merge(status: "Disabled"), incoming.merge(expiration: { days: 2 }),
        incoming.merge(filter: { prefix: "incoming/", object_size_greater_than: 100 }),
        versions.merge(filter: { prefix: "incoming/" }),
        versions.merge(noncurrent_version_expiration: { noncurrent_days: 1, newer_noncurrent_versions: 1 }) ]
    end

    it "fails both retention checks" do
      expect { run_check }.to raise_error(SystemExit).and output(/FAIL Version retention\nFAIL Incoming expiry/).to_stdout
        .and output(/checks failed/).to_stderr
    end
  end

  it "fails on partial public access protection and missing encryption defaults" do
    client.stub_responses(:get_public_access_block, public_access_block_configuration: block.merge(ignore_public_acls: false))
    client.stub_responses(:get_bucket_encryption, server_side_encryption_configuration: { rules: [] })
    expect { run_check }.to raise_error(SystemExit).and output(/FAIL Block Public Access\nFAIL Default encryption/).to_stdout
      .and output(/checks failed/).to_stderr
  end

  it "fails closed without printing the provider message" do
    client.stub_responses(:get_bucket_lifecycle_configuration, "AccessDenied")
    expect { run_check }.to raise_error(SystemExit).and output(/\AFAIL Unable to verify private bucket \(Aws::S3::Errors::AccessDenied\)\n\z/).to_stderr
  end
end
