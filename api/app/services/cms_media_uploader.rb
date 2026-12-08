require "aws-sdk-s3"
require "digest"

class CmsMediaUploader
  class Error < StandardError; end
  class ConfigurationError < Error; end

  DEFAULT_REGION = "ap-southeast-1".freeze
  DEFAULT_PREFIX = "ambros-poc".freeze

  ALLOWED_CONTENT_TYPES = {
    ".jpg" => "image/jpeg",
    ".jpeg" => "image/jpeg",
    ".png" => "image/png",
    ".webp" => "image/webp",
    ".avif" => "image/avif",
    ".svg" => "image/svg+xml",
    ".pdf" => "application/pdf"
  }.freeze

  class_attribute :client_factory, default: nil

  def self.upload_directory!(directory:, prefix: DEFAULT_PREFIX, s3_client: nil, env: ENV)
    new(directory: directory, prefix: prefix, s3_client: s3_client, env: env).upload!
  end

  def initialize(directory:, prefix: DEFAULT_PREFIX, s3_client: nil, env: ENV)
    @directory = directory.to_s.strip
    @prefix = normalize_prefix(prefix)
    @s3_client = s3_client
    @env = env
  end

  def upload!
    raise Error, "Media directory not found: #{@directory.inspect}" unless File.directory?(@directory)

    bucket = resolve_bucket!
    region = resolve_region
    client = resolve_client(region)
    root = File.expand_path(@directory)

    files = Dir.glob(File.join(root, "**", "*"))
               .select { |path| File.file?(path) }
               .sort

    uploaded = []

    files.each do |file_path|
      ext = File.extname(file_path).downcase
      content_type = ALLOWED_CONTENT_TYPES[ext]
      next if content_type.nil?

      relative_path = file_path.delete_prefix("#{root}/").split(File::SEPARATOR).reject(&:empty?).join("/")
      next if relative_path.empty? || relative_path.include?("..")

      object_key = @prefix.empty? ? relative_path : "#{@prefix}/#{relative_path}"
      bytes = File.binread(file_path)

      client.put_object(
        bucket: bucket,
        key: object_key,
        body: bytes,
        content_type: content_type,
        cache_control: "public, max-age=31536000, immutable"
      )

      uploaded << {
        object_key: object_key,
        public_url: build_public_url(bucket: bucket, region: region, object_key: object_key),
        content_type: content_type,
        byte_size: bytes.bytesize,
        sha256: Digest::SHA256.hexdigest(bytes)
      }
    end

    uploaded
  end

  private

  def normalize_prefix(raw_prefix)
    segments = raw_prefix.to_s.strip.split("/").map(&:strip).reject(&:empty?)
    if segments.any? { |segment| segment == "." || segment == ".." || !segment.match?(/\A[a-zA-Z0-9._-]+\z/) }
      raise Error, "Invalid media upload prefix: #{raw_prefix.inspect}"
    end

    segments.join("/")
  end

  def resolve_bucket!
    bucket = @env["AWS_S3_MEDIA_BUCKET"].to_s.strip
    raise ConfigurationError, "AWS_S3_MEDIA_BUCKET is not configured." if bucket.empty?

    bucket
  end

  def resolve_region
    @env["AWS_REGION"].to_s.strip.presence || DEFAULT_REGION
  end

  def resolve_client(region)
    return @s3_client if @s3_client
    return self.class.client_factory.call(region: region, env: @env) if self.class.client_factory

    access_key = @env["AWS_ACCESS_KEY_ID"].to_s.strip
    secret_key = @env["AWS_SECRET_ACCESS_KEY"].to_s.strip
    if access_key.blank? || secret_key.blank?
      raise ConfigurationError, "AWS credentials for public media uploads are not configured."
    end

    session_token = @env["AWS_SESSION_TOKEN"].to_s.strip.presence
    creds = session_token ? Aws::Credentials.new(access_key, secret_key, session_token) : Aws::Credentials.new(access_key, secret_key)

    Aws::S3::Client.new(region: region, credentials: creds)
  end

  def build_public_url(bucket:, region:, object_key:)
    cdn_base = @env["MEDIA_CDN_BASE_URL"].to_s.strip
    if cdn_base.present?
      "#{cdn_base.chomp('/')}/#{object_key.delete_prefix('/')}"
    else
      "https://#{bucket}.s3.#{region}.amazonaws.com/#{object_key.delete_prefix('/')}"
    end
  end
end
