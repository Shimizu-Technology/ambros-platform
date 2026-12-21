require "aws-sdk-s3"
require "cgi"
require "digest"
require "securerandom"

class PrivateDocumentStorage
  class Error < StandardError; end
  class ConfigurationError < Error; end
  class ObjectTooLargeError < Error; end
  class PreconditionFailedError < Error; end
  class StorageUnavailableError < Error; end

  MIN_BYTE_SIZE = 1
  MAX_BYTE_SIZE = 10_485_760 # 10 MB
  UPLOAD_EXPIRES_IN = 600 # 10 minutes
  DOWNLOAD_EXPIRES_IN = 60 # 60 seconds
  DEFAULT_REGION = "ap-southeast-1".freeze

  class_attribute :adapter, default: nil

  class S3Adapter
    def initialize(env: ENV)
      @env = env
    end

    def presign_post(key:, content_type:, min_bytes: MIN_BYTE_SIZE, max_bytes: MAX_BYTE_SIZE, expires_in: UPLOAD_EXPIRES_IN)
      bucket_name = resolve_bucket!
      region = resolve_region
      creds = resolve_credentials!

      presigned = Aws::S3::PresignedPost.new(
        creds,
        region,
        bucket_name,
        key: key,
        content_type: content_type,
        content_length_range: min_bytes..max_bytes,
        server_side_encryption: "AES256",
        signature_expiration: Time.current + expires_in.seconds
      )

      {
        url: presigned.url,
        fields: presigned.fields
      }
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Private document storage error: #{e.class}"
    end

    # Server-side encrypted, like every presigned upload into this bucket. `body` may be a String or
    # an IO (RewardQrPrintJob passes its Tempfile, rewound).
    def put_object(key:, body:, content_type: "application/octet-stream")
      body.rewind if body.respond_to?(:rewind)
      client.put_object(bucket: resolve_bucket!, key: key, body: body, content_type: content_type,
                        server_side_encryption: "AES256")
      true
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Private document storage error: #{e.class}"
    end

    def head_object(key:)
      response = client.head_object(bucket: resolve_bucket!, key: key)
      {
        content_length: response.content_length.to_i,
        content_type: response.content_type.to_s,
        etag: response.etag.to_s
      }
    rescue Aws::S3::Errors::NotFound, Aws::S3::Errors::NoSuchKey
      nil
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Private document storage error: #{e.class}"
    end

    def get_object(key:, max_bytes: MAX_BYTE_SIZE)
      meta = head_object(key: key)
      return nil if meta.nil?

      if meta[:content_length] > max_bytes
        raise ObjectTooLargeError, "Uploaded object exceeds maximum allowed size (#{max_bytes} bytes)."
      end

      response = client.get_object(bucket: resolve_bucket!, key: key)
      bytes = response.body.read.to_s.b
      if bytes.bytesize > max_bytes
        raise ObjectTooLargeError, "Uploaded object exceeds maximum allowed size (#{max_bytes} bytes)."
      end

      {
        bytes: bytes,
        etag: response.etag.to_s.presence || meta[:etag].to_s,
        content_type: response.content_type.to_s.presence || meta[:content_type].to_s,
        content_length: bytes.bytesize
      }
    rescue Aws::S3::Errors::NotFound, Aws::S3::Errors::NoSuchKey
      nil
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Private document storage error: #{e.class}"
    end

    def get_object_bytes(key:, max_bytes: MAX_BYTE_SIZE)
      get_object(key: key, max_bytes: max_bytes)&.fetch(:bytes)
    end

    def copy_object(source_key:, destination_key:, content_type:, if_match: nil)
      bucket_name = resolve_bucket!
      encoded_source = "#{bucket_name}/#{source_key.split('/').map { |seg| CGI.escape(seg) }.join('/')}"
      copy_params = {
        bucket: bucket_name,
        key: destination_key,
        copy_source: encoded_source,
        content_type: content_type,
        metadata_directive: "REPLACE",
        server_side_encryption: "AES256"
      }
      copy_params[:copy_source_if_match] = if_match if if_match.present?

      client.copy_object(copy_params)
      true
    rescue Aws::S3::Errors::PreconditionFailed
      raise PreconditionFailedError, "Source object changed before copy completed."
    rescue Aws::Errors::ServiceError => e
      if precondition_failed_error?(e)
        raise PreconditionFailedError, "Source object changed before copy completed."
      end

      raise StorageUnavailableError, "Private document storage error: #{e.class}"
    rescue Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Private document storage error: #{e.class}"
    end

    def delete_object(key:)
      client.delete_object(bucket: resolve_bucket!, key: key)
      true
    rescue Aws::S3::Errors::NotFound, Aws::S3::Errors::NoSuchKey
      true
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Private document storage error: #{e.class}"
    end

    def presign_get(key:, filename:, content_type:, expires_in: DOWNLOAD_EXPIRES_IN)
      signer = Aws::S3::Presigner.new(client: client)
      signer.presigned_url(
        :get_object,
        bucket: resolve_bucket!,
        key: key,
        expires_in: expires_in,
        response_content_disposition: PrivateDocumentStorage.attachment_disposition(filename),
        response_content_type: content_type,
        response_cache_control: "no-store"
      )
    rescue Aws::Errors::ServiceError, Seahorse::Client::NetworkingError => e
      raise StorageUnavailableError, "Private document storage error: #{e.class}"
    end

    def launch_checks
      PrivateBucketChecks.new(client, resolve_bucket!).call
    end

    private

    def precondition_failed_error?(error)
      error.code.to_s == "PreconditionFailed" ||
        error.context&.http_response&.status_code.to_i == 412
    end

    def resolve_bucket!
      bucket = @env["AWS_S3_PRIVATE_BUCKET"].to_s.strip.presence ||
               @env["AWS_PRIVATE_BUCKET"].to_s.strip.presence
      if bucket.blank?
        raise ConfigurationError, "Private applicant document bucket is not configured."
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
        raise ConfigurationError, "AWS credentials for private applicant document storage are not configured."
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
    attr_reader :objects, :deleted_keys, :presigned_posts, :presigned_gets

    def initialize(base_url: "https://private-storage.example.test")
      @base_url = base_url.to_s.sub(%r{/+\z}, "")
      @objects = {}
      @deleted_keys = []
      @presigned_posts = []
      @presigned_gets = []
    end

    def put_object(key:, body:, content_type: "application/octet-stream")
      binary = (body.respond_to?(:read) ? body.tap { |io| io.rewind if io.respond_to?(:rewind) }.read : body).to_s.b
      @objects[key] = {
        body: binary,
        content_length: binary.bytesize,
        content_type: content_type,
        etag: "\"#{Digest::MD5.hexdigest(binary)}\""
      }
    end

    def presign_post(key:, content_type:, min_bytes: MIN_BYTE_SIZE, max_bytes: MAX_BYTE_SIZE, expires_in: UPLOAD_EXPIRES_IN)
      record = {
        url: "#{@base_url}/upload",
        fields: {
          "key" => key,
          "Content-Type" => content_type,
          "x-amz-server-side-encryption" => "AES256",
          "x-amz-meta-min-bytes" => min_bytes.to_s,
          "x-amz-meta-max-bytes" => max_bytes.to_s,
          "x-amz-meta-expires-in" => expires_in.to_s
        }
      }
      @presigned_posts << record
      record
    end

    def head_object(key:)
      obj = @objects[key]
      return nil if obj.nil?

      {
        content_length: obj[:content_length],
        content_type: obj[:content_type],
        etag: obj[:etag]
      }
    end

    def get_object(key:, max_bytes: MAX_BYTE_SIZE)
      obj = @objects[key]
      return nil if obj.nil?

      if obj[:content_length] > max_bytes
        raise ObjectTooLargeError, "Uploaded object exceeds maximum allowed size (#{max_bytes} bytes)."
      end

      {
        bytes: obj[:body].dup,
        etag: obj[:etag],
        content_type: obj[:content_type],
        content_length: obj[:content_length]
      }
    end

    def get_object_bytes(key:, max_bytes: MAX_BYTE_SIZE)
      get_object(key: key, max_bytes: max_bytes)&.fetch(:bytes)
    end

    def copy_object(source_key:, destination_key:, content_type:, if_match: nil)
      obj = @objects[source_key]
      raise Error, "Source object not found: #{source_key}" if obj.nil?

      if if_match.present? && obj[:etag].to_s != if_match.to_s
        raise PreconditionFailedError, "Source object changed before copy completed."
      end

      @objects[destination_key] = obj.merge(content_type: content_type, body: obj[:body].dup)
      true
    end

    def delete_object(key:)
      @objects.delete(key)
      @deleted_keys << key
      true
    end

    def presign_get(key:, filename:, content_type:, expires_in: DOWNLOAD_EXPIRES_IN)
      disposition = PrivateDocumentStorage.attachment_disposition(filename)
      query = URI.encode_www_form(
        "X-Amz-Expires" => expires_in.to_s,
        "response-content-disposition" => disposition,
        "response-content-type" => content_type,
        "response-cache-control" => "no-store"
      )
      url = "#{@base_url}/#{key}?#{query}"
      @presigned_gets << {
        key: key,
        filename: filename,
        content_type: content_type,
        expires_in: expires_in,
        disposition: disposition,
        url: url
      }
      url
    end
  end

  class << self
    def active_adapter
      adapter || S3Adapter.new
    end

    def presign_post(**kwargs)
      active_adapter.presign_post(**kwargs)
    end

    def put_object(key:, body:, content_type: "application/octet-stream")
      active_adapter.put_object(key: key, body: body, content_type: content_type)
    end

    def head_object(key:)
      active_adapter.head_object(key: key)
    end

    def get_object(key:, max_bytes: MAX_BYTE_SIZE)
      active_adapter.get_object(key: key, max_bytes: max_bytes)
    end

    def get_object_bytes(key:, max_bytes: MAX_BYTE_SIZE)
      active_adapter.get_object_bytes(key: key, max_bytes: max_bytes)
    end

    def copy_object(source_key:, destination_key:, content_type:, if_match: nil)
      active_adapter.copy_object(
        source_key: source_key,
        destination_key: destination_key,
        content_type: content_type,
        if_match: if_match
      )
    end

    def delete_object(key:)
      active_adapter.delete_object(key: key)
    end

    def presign_get(key:, filename:, content_type:, expires_in: DOWNLOAD_EXPIRES_IN)
      active_adapter.presign_get(
        key: key,
        filename: filename,
        content_type: content_type,
        expires_in: expires_in
      )
    end

    def sanitize_filename(raw_name)
      base = raw_name.to_s.split(/[\/\\]/).last.to_s
      ascii = base.encode("ASCII", invalid: :replace, undef: :replace, replace: "")
      cleaned = ascii
                  .gsub(/[\x00-\x1F\x7F"';\\]+/, "")
                  .gsub(/[^A-Za-z0-9._ -]+/, "_")
                  .gsub(/\s+/, " ")
                  .strip
                  .gsub(/\A[._ -]+/, "")

      return "applicant-document" if cleaned.empty?

      if cleaned.length > 120
        ext = File.extname(cleaned)
        stem = cleaned.delete_suffix(ext).slice(0, [ 120 - ext.length, 1 ].max)
        cleaned = "#{stem}#{ext}"
      end

      cleaned
    end

    def attachment_disposition(filename)
      safe = sanitize_filename(filename)
      "attachment; filename=\"#{safe}\""
    end
  end
end
