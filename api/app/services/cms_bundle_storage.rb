require "aws-sdk-s3"
require "json"

class CmsBundleStorage
  class Error < StandardError; end
  class ConfigurationError < Error; end
  class NotFoundError < Error; end
  class StorageUnavailableError < Error; end

  DEFAULT_REGION = "ap-southeast-1".freeze

  class_attribute :adapter, default: nil

  class S3Adapter
    def initialize(env: ENV)
      @env = env
    end

    def get_object(key:)
      response = client.get_object(bucket: resolve_bucket!, key: key)
      response.body.read.to_s
    rescue Aws::S3::Errors::NotFound, Aws::S3::Errors::NoSuchKey
      raise NotFoundError, "Seed or promotion bundle not found in private S3 at key '#{key}'."
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Private bundle storage error: #{e.class}"
    end

    def put_object(key:, body:, content_type: "application/json")
      client.put_object(
        bucket: resolve_bucket!,
        key: key,
        body: body.to_s,
        content_type: content_type,
        server_side_encryption: "AES256"
      )
      true
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Private bundle storage error: #{e.class}"
    end

    private

    def resolve_bucket!
      bucket = @env["AWS_S3_PRIVATE_BUCKET"].to_s.strip.presence ||
               @env["AWS_PRIVATE_BUCKET"].to_s.strip.presence
      if bucket.blank?
        raise ConfigurationError, "AWS_S3_PRIVATE_BUCKET is not configured."
      end

      bucket
    end

    def resolve_region
      @env["AWS_REGION"].to_s.strip.presence || DEFAULT_REGION
    end

    def resolve_credentials!
      access_key = @env["AWS_ACCESS_KEY_ID"].to_s.strip
      secret_key = @env["AWS_SECRET_ACCESS_KEY"].to_s.strip
      if access_key.blank? || secret_key.blank?
        raise ConfigurationError, "AWS credentials for private bundle storage are not configured."
      end

      session_token = @env["AWS_SESSION_TOKEN"].to_s.strip.presence
      if session_token
        Aws::Credentials.new(access_key, secret_key, session_token)
      else
        Aws::Credentials.new(access_key, secret_key)
      end
    end

    def client
      @client ||= Aws::S3::Client.new(
        region: resolve_region,
        credentials: resolve_credentials!
      )
    end
  end

  class MemoryAdapter
    attr_reader :objects

    def initialize
      @objects = {}
    end

    def put_object(key:, body:, content_type: "application/json")
      @objects[key.to_s] = {
        body: body.to_s,
        content_type: content_type
      }
      true
    end

    def get_object(key:)
      record = @objects[key.to_s]
      raise NotFoundError, "Seed or promotion bundle not found at key '#{key}'." if record.nil?

      record[:body].dup
    end
  end

  class << self
    def active_adapter
      adapter || S3Adapter.new
    end

    def get_json(key:, storage_adapter: nil)
      raw = (storage_adapter || active_adapter).get_object(key: key)
      JSON.parse(raw)
    rescue JSON::ParserError => e
      raise Error, "Invalid JSON in bundle '#{key}': #{e.message}"
    end

    def put_json(key:, payload:, storage_adapter: nil)
      body = JSON.pretty_generate(payload)
      (storage_adapter || active_adapter).put_object(
        key: key,
        body: body,
        content_type: "application/json"
      )
    end
  end
end
