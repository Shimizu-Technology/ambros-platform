require "rails_helper"

# The public media bucket adapter (slice M1), against aws-sdk's own stubbed client: every request
# is checked, nothing leaves the machine.
RSpec.describe PublicMediaStorage::S3Adapter do
  let(:client) { Aws::S3::Client.new(stub_responses: true, region: "ap-southeast-1", credentials: Aws::Credentials.new("x", "y")) }
  let(:env) { { "AWS_S3_MEDIA_BUCKET" => "spec-media-bucket" } }
  let(:adapter) { described_class.new(env: env, client: client) }

  it "writes WebP sizes with a year-long immutable Cache-Control to the configured bucket" do
    adapter.put_object(key: "media/2026/spec-large.webp", body: "webp-bytes", content_type: "image/webp")

    request = client.api_requests.last
    expect(request[:operation_name]).to eq(:put_object)
    expect(request[:params]).to include(bucket: "spec-media-bucket", key: "media/2026/spec-large.webp", content_type: "image/webp",
                                        cache_control: "public, max-age=31536000, immutable", server_side_encryption: "AES256")
    expect(request[:params]).not_to have_key(:acl)
  end

  it "moves a replaced file under replaced/ (copy, then delete)" do
    adapter.move_object(source_key: "media/2026/old large.webp", destination_key: "replaced/media/2026/old large.webp")

    copy, delete = client.api_requests.last(2)
    expect(copy[:operation_name]).to eq(:copy_object)
    expect(copy[:params]).to include(bucket: "spec-media-bucket", key: "replaced/media/2026/old large.webp",
                                     copy_source: "spec-media-bucket/media/2026/old%20large.webp")
    expect(delete[:params]).to include(key: "media/2026/old large.webp")
  end

  it "turns S3 errors into StorageUnavailableError and refuses to run unconfigured" do
    client.stub_responses(:put_object, "ServiceUnavailable")
    expect { adapter.put_object(key: "k", body: "b", content_type: "image/webp") }
      .to raise_error(PublicMediaStorage::StorageUnavailableError)

    unconfigured = described_class.new(env: {}, client: client)
    expect { unconfigured.put_object(key: "k", body: "b", content_type: "image/webp") }
      .to raise_error(PublicMediaStorage::ConfigurationError, /AWS_S3_MEDIA_BUCKET/)
  end
end
