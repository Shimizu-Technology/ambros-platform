require "aws-sdk-s3"
require "uri"

# The public media bucket (slice M1): processed WebP sizes only, served through CloudFront at
# MEDIA_CDN_BASE_URL. Originals never land here; they stay in the private bucket's incoming/
# prefix until processed. Bucket, region and keys all come from ENV, so the bucket can move to
# Ambros's AWS account by changing settings, not code.
#
#   AWS_S3_MEDIA_BUCKET   the public media bucket (required)
#   AWS_S3_MEDIA_REGION   its region (defaults to AWS_REGION, then ap-southeast-1)
#   AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY (/ AWS_SESSION_TOKEN)  the API's key
#
# Keys are immutable (media/{yyyy}/{uuid}-{size}.webp): a replaced photo gets new keys, so the
# year-long immutable Cache-Control is safe. Old files move under replaced/, which the bucket's
# lifecycle rule expires after 30 days.
class PublicMediaStorage
  class Error < StandardError; end
  class ConfigurationError < Error; end
  class StorageUnavailableError < Error; end

  CACHE_CONTROL = "public, max-age=31536000, immutable".freeze
  REPLACED_PREFIX = "replaced/".freeze
  DEFAULT_REGION = "ap-southeast-1".freeze

  class_attribute :adapter, default: nil

  class S3Adapter
    def initialize(env: ENV, client: nil)
      @env = env
      @client = client
    end

    def put_object(key:, body:, content_type:)
      client.put_object(bucket: bucket, key: key, body: body, content_type: content_type,
                        cache_control: CACHE_CONTROL, server_side_encryption: "AES256")
      true
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Public media storage error: #{e.class}"
    end

    def move_object(source_key:, destination_key:)
      encoded = "#{bucket}/#{source_key.split('/').map { |segment| URI.encode_uri_component(segment) }.join('/')}"
      client.copy_object(bucket: bucket, key: destination_key, copy_source: encoded,
                         metadata_directive: "COPY", server_side_encryption: "AES256")
      client.delete_object(bucket: bucket, key: source_key)
      true
    rescue Aws::S3::Errors::NoSuchKey, Aws::S3::Errors::NotFound
      false
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Public media storage error: #{e.class}"
    end

    def delete_object(key:)
      client.delete_object(bucket: bucket, key: key)
      true
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Public media storage error: #{e.class}"
    end

    private

    def bucket
      name = @env["AWS_S3_MEDIA_BUCKET"].to_s.strip
      raise ConfigurationError, "AWS_S3_MEDIA_BUCKET is not configured." if name.empty?

      name
    end

    def region
      @env["AWS_S3_MEDIA_REGION"].to_s.strip.presence || @env["AWS_REGION"].to_s.strip.presence || DEFAULT_REGION
    end

    def client
      @client ||= begin
        access_key = @env["AWS_ACCESS_KEY_ID"].to_s.strip
        secret_key = @env["AWS_SECRET_ACCESS_KEY"].to_s.strip
        raise ConfigurationError, "AWS credentials for public media storage are not configured." if access_key.empty? || secret_key.empty?

        Aws::S3::Client.new(
          region: region,
          credentials: Aws::Credentials.new(access_key, secret_key, @env["AWS_SESSION_TOKEN"].to_s.strip.presence)
        )
      end
    end
  end

  class MemoryAdapter
    attr_reader :objects, :deleted_keys

    def initialize
      @objects = {}
      @deleted_keys = []
    end

    def put_object(key:, body:, content_type:)
      @objects[key] = { body: body.to_s.b, content_type: content_type, cache_control: CACHE_CONTROL }
      true
    end

    def move_object(source_key:, destination_key:)
      object = @objects.delete(source_key)
      return false if object.nil?

      @objects[destination_key] = object
      true
    end

    def delete_object(key:)
      @objects.delete(key)
      @deleted_keys << key
      true
    end
  end

  class << self
    def active_adapter
      adapter || S3Adapter.new
    end

    # An adapter is set (specs), or the media bucket is named.
    def configured?(env: ENV)
      adapter.present? || env["AWS_S3_MEDIA_BUCKET"].to_s.strip.present?
    end

    def put_object(key:, body:, content_type:)
      active_adapter.put_object(key: key, body: body, content_type: content_type)
    end

    def move_to_replaced(key)
      active_adapter.move_object(source_key: key, destination_key: "#{REPLACED_PREFIX}#{key}")
    end

    def delete_object(key:)
      active_adapter.delete_object(key: key)
    end
  end
end
