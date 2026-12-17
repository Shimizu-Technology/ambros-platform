require "vips"

# Turns an uploaded original into the WebP sizes the sites serve (slice M1). Nothing the browser
# sends is trusted: the type comes from the file's own bytes, the size is read from the header
# before any pixels are decoded, and every output is re-encoded from decoded pixels, so EXIF, GPS
# and anything hidden in the original never reach the public bucket.
#
# Steps, each refusing with a plain sentence staff can act on:
#   1. byte size within MediaUpload::MAX_BYTE_SIZE;
#   2. magic bytes say JPEG, PNG, WebP or HEIC/HEIF, and match the declared type;
#   3. no second format hiding in the file (a polyglot: PDF, ZIP, HTML, SVG or script markers);
#   4. libvips reads the header only, through the sniffed type's own loader. Every other loader
#      (GIF, TIFF, PDF, SVG, ...) is blocked process-wide, so nothing else can be reached. The
#      dimensions must stay under the pixel cap (decompression bombs stop here);
#   5. decode once (shrink-on-load) to the large size, auto-rotate, then shrink medium and thumb
#      from those pixels and write WebP with no metadata.
#
# Memory: Render's Starter instance has 512 MB, so libvips runs with one worker thread and a small
# operation cache (also VIPS_CONCURRENCY=1 in the Dockerfile).
#
# Metadata removal doesn't trust one libvips switch: the pixels are copied into a fresh image that
# carries no fields at all, and any EXIF, XMP or ICC chunk is then cut out of the WebP container.
# Debian bookworm's libvips 8.14 ignores `strip` on WebP and writes an EXIF block anyway.
class MediaImageProcessor
  class Refused < StandardError
    attr_reader :code

    def initialize(code, message)
      @code = code
      super(message)
    end
  end

  Variant = Data.define(:name, :bytes, :width, :height)
  Result = Data.define(:content_type, :width, :height, :byte_size, :variants)

  MAX_PIXELS = 50_000_000
  MAX_SIDE = 20_000
  # Long side of each WebP size. large is also the cap for the stored photo.
  SIZES = { "thumb" => 480, "medium" => 1200, "large" => 2400 }.freeze
  # medium is what phones show full screen. They pack 2 to 3 screen pixels into each point, where
  # quality 60 looks the same as 80 and weighs about a third less.
  WEBP_QUALITY = { "thumb" => 80, "medium" => 60, "large" => 80 }.freeze
  METADATA_CHUNKS = [ "EXIF".b, "XMP ".b, "ICCP".b ].freeze
  VP8X_ICC_FLAG = 0x20
  VP8X_EXIF_FLAG = 0x08
  VP8X_XMP_FLAG = 0x04

  # sniffed type => [declared types it may arrive as, the libvips buffer loader that reads it]
  TYPES = {
    "image/jpeg" => [ %w[image/jpeg], :jpegload_buffer ],
    "image/png" => [ %w[image/png], :pngload_buffer ],
    "image/webp" => [ %w[image/webp], :webpload_buffer ],
    "image/heif" => [ %w[image/heic image/heif], :heifload_buffer ]
  }.freeze
  # The only libvips loader classes left open (their buffer and source loaders included).
  ALLOWED_LOADERS = %w[VipsForeignLoadJpeg VipsForeignLoadPng VipsForeignLoadWebp VipsForeignLoadHeif].freeze
  VIPS_CACHE_MAX_OPERATIONS = 10
  VIPS_CACHE_MAX_BYTES = 16 * 1024 * 1024
  HEIF_BRANDS = %w[heic heix heim heis hevc hevx mif1 msf1 avif].freeze

  # Markers of another format inside an image. Scanned at the start and end of the file, where a
  # second format's header or trailer has to sit for another parser to find it. "<?xml" is left
  # out on purpose: camera XMP metadata can carry it in an ordinary photo.
  POLYGLOT_MARKERS = [
    "%PDF-", "<script", "<html", "<svg", "<!doctype", "<iframe", "<?php", "javascript:"
  ].freeze
  POLYGLOT_SCAN_BYTES = 4096
  ZIP_LOCAL_HEADER = "PK\x03\x04".b
  ZIP_END_OF_DIRECTORY = "PK\x05\x06".b

  MESSAGES = {
    "too_large_file" => "This file is over 25 MB. Make it smaller and try again.",
    "not_a_photo" => "This file isn't a photo we can use. Try a JPG or PNG.",
    "type_mismatch" => "This file isn't the kind of photo its name says. Save it again as a JPG or PNG and try again.",
    "hidden_content" => "This file has something besides a photo hidden inside it, so we can't use it.",
    "too_many_pixels" => "This photo is too large (over 50 megapixels). Make it smaller and try again.",
    "unreadable" => "We couldn't read this photo. It may be damaged; try exporting it again."
  }.freeze

  def self.call(bytes, declared_content_type:)
    new(bytes, declared_content_type).call
  end

  # Blocks every libvips loader except JPEG, PNG, WebP and HEIF, and caps libvips threads and cache.
  # Idempotent; runs before each file is processed.
  def self.configure_vips!
    return if @vips_configured

    Vips.block("VipsForeignLoad", true)
    ALLOWED_LOADERS.each { |loader| Vips.block(loader, false) }
    Vips.concurrency_set(1)
    Vips.cache_set_max(VIPS_CACHE_MAX_OPERATIONS)
    Vips.cache_set_max_mem(VIPS_CACHE_MAX_BYTES)
    @vips_configured = true
  end

  # Removes EXIF, XMP and ICC chunks from a WebP (RIFF) file and clears their flags in the VP8X
  # header (an ICC profile can carry a name or a device serial).
  def self.strip_webp_metadata(bytes)
    return bytes unless bytes.byteslice(0, 4) == "RIFF".b && bytes.byteslice(8, 4) == "WEBP".b

    body = +"".b
    position = 12
    while position + 8 <= bytes.bytesize
      fourcc = bytes.byteslice(position, 4)
      size = bytes.byteslice(position + 4, 4).unpack1("V")
      chunk = bytes.byteslice(position, 8 + size + (size & 1)).dup
      chunk.setbyte(8, chunk.getbyte(8) & ~(VP8X_ICC_FLAG | VP8X_EXIF_FLAG | VP8X_XMP_FLAG)) if fourcc == "VP8X".b
      body << chunk unless METADATA_CHUNKS.include?(fourcc)
      position += 8 + size + (size & 1)
    end
    "RIFF".b + [ body.bytesize + 4 ].pack("V") + "WEBP".b + body
  end

  def self.refuse!(code)
    raise Refused.new(code, MESSAGES.fetch(code))
  end

  def initialize(bytes, declared_content_type)
    @bytes = bytes.to_s.b
    @declared = declared_content_type.to_s.strip.downcase
  end

  def call
    self.class.refuse!("too_large_file") if @bytes.bytesize > MediaUpload::MAX_BYTE_SIZE
    sniffed = sniff_type
    self.class.refuse!("not_a_photo") if sniffed.nil?
    declared_types, loader = TYPES.fetch(sniffed)
    self.class.refuse!("type_mismatch") unless declared_types.include?(@declared)
    self.class.refuse!("hidden_content") if polyglot?

    self.class.configure_vips!
    header = read_header(loader)
    self.class.refuse!("too_many_pixels") if header.width > MAX_SIDE || header.height > MAX_SIDE ||
                                             header.width.to_i * header.height.to_i > MAX_PIXELS

    variants = render_variants
    large = variants.last
    Result.new(content_type: sniffed, width: large.width, height: large.height, byte_size: @bytes.bytesize,
               variants: variants)
  end

  private

  def sniff_type
    head = @bytes.byteslice(0, 16).to_s
    return "image/jpeg" if head.start_with?("\xFF\xD8\xFF".b)
    return "image/png" if head.start_with?("\x89PNG\r\n\x1A\n".b)
    return "image/webp" if head.start_with?("RIFF".b) && head.byteslice(8, 4) == "WEBP".b
    return "image/heif" if head.byteslice(4, 4) == "ftyp".b && HEIF_BRANDS.include?(head.byteslice(8, 4))

    nil
  end

  def polyglot?
    edges = (@bytes.byteslice(0, POLYGLOT_SCAN_BYTES).to_s + @bytes.byteslice(-POLYGLOT_SCAN_BYTES, POLYGLOT_SCAN_BYTES).to_s).downcase
    return true if POLYGLOT_MARKERS.any? { |marker| edges.include?(marker.downcase.b) }

    # A ZIP (or JAR, DOCX) appended to an image: its end-of-directory record sits in the last
    # 64 KB, and a local file header appears somewhere before it. Both are needed, so four random
    # bytes in compressed pixels can't trip it.
    tail = @bytes.byteslice([ @bytes.bytesize - 65_558, 0 ].max, 65_558).to_s
    tail.include?(ZIP_END_OF_DIRECTORY) && @bytes.include?(ZIP_LOCAL_HEADER)
  end

  # Header only, through the sniffed type's own loader: libvips opens images lazily, so width and
  # height are known before any pixel is decoded.
  def read_header(loader)
    Vips::Image.public_send(loader, @bytes, access: :sequential, fail_on: :error)
  rescue Vips::Error
    self.class.refuse!("unreadable")
  end

  # Decodes once: the large size comes straight from the file (shrink-on-load, auto-rotated), and
  # medium and thumb are shrunk from those pixels.
  def render_variants
    large_side = SIZES.fetch("large")
    image = Vips::Image.thumbnail_buffer(@bytes, large_side, height: large_side, size: :down,
                                                             option_string: "fail_on=error")
    image = image.colourspace(:srgb) unless %i[srgb b_w].include?(image.interpretation)
    image = image.extract_band(0, n: 4) if image.bands > 4
    # Same pixels in a new image with no metadata fields (EXIF, GPS, XMP, ICC, orientation).
    pixels = Vips::Image.new_from_memory(image.write_to_memory, image.width, image.height, image.bands, image.format)
                        .copy(interpretation: image.bands >= 3 ? :srgb : :b_w)
    SIZES.map do |name, long_side|
      sized = long_side >= large_side ? pixels : pixels.thumbnail_image(long_side, height: long_side, size: :down)
      webp = self.class.strip_webp_metadata(sized.webpsave_buffer(Q: WEBP_QUALITY.fetch(name), **strip_options))
      Variant.new(name: name, bytes: webp, width: sized.width, height: sized.height)
    end
  rescue Vips::Error
    self.class.refuse!("unreadable")
  end

  # libvips 8.15 replaced `strip` with `keep`; Debian bookworm ships 8.14.
  def strip_options
    Vips.at_least_libvips?(8, 15) ? { keep: :none } : { strip: true }
  end
end
