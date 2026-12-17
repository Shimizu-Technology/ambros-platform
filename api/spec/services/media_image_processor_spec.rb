require "rails_helper"

# Real libvips on small fixture images (slice M1). Nothing is stubbed here.
RSpec.describe MediaImageProcessor do
  def process(bytes, type)
    described_class.call(bytes, declared_content_type: type)
  end

  def refusal_code(bytes, type)
    process(bytes, type)
    nil
  rescue MediaImageProcessor::Refused => e
    e.code
  end

  it "strips EXIF and GPS from a JPEG and writes three WebP sizes" do
    original = jpeg_with_gps
    expect(vips_fields(original)).to include("exif-ifd3-GPSLatitude", "exif-data")

    result = process(original, "image/jpeg")

    expect(result.content_type).to eq("image/jpeg")
    expect(result.variants.map(&:name)).to eq(%w[thumb medium large])
    result.variants.each do |variant|
      expect(variant.bytes.byteslice(0, 4)).to eq("RIFF")
      expect(variant.bytes.byteslice(8, 4)).to eq("WEBP")
      fields = vips_fields(variant.bytes)
      expect(fields.grep(/exif|gps|xmp|icc|iptc|orientation/i)).to eq([]), "#{variant.name} kept #{fields.grep(/exif|gps|xmp/i)}"
      expect(riff_chunks(variant.bytes)).not_to include("EXIF", "XMP ")
    end
  end

  def riff_chunks(bytes)
    chunks = []
    position = 12
    while position + 8 <= bytes.bytesize
      size = bytes.byteslice(position + 4, 4).unpack1("V")
      chunks << bytes.byteslice(position, 4)
      position += 8 + size + (size & 1)
    end
    chunks
  end

  # Debian's libvips 8.14 writes an EXIF chunk into every WebP even when told to strip it, so the
  # container is cleaned by hand. A WebP built here with EXIF and XMP chunks loses both, keeps its
  # image data, and still decodes.
  it "cuts EXIF and XMP chunks out of a WebP container and clears their header flags" do
    plain = described_class.strip_webp_metadata(
      Vips::Image.black(8, 8).add(50).cast(:uchar).bandjoin([ 50, 255 ]).webpsave_buffer(Q: 80)
    )
    chunks = plain.byteslice(12..)
    # Extended format (VP8X) announcing EXIF and XMP, whatever libvips wrote first.
    if chunks.start_with?("VP8X".b)
      vp8x = chunks.byteslice(0, 18).dup
      vp8x.setbyte(8, vp8x.getbyte(8) | 0x08 | 0x04)
      image_chunks = chunks.byteslice(18..)
    else
      vp8x = "VP8X".b + [ 10 ].pack("V") + [ 0x08 | 0x04, 0, 0, 0 ].pack("C4") + [ 7, 0, 0, 7, 0, 0 ].pack("C6")
      image_chunks = chunks
    end
    exif = "EXIF".b + [ 5 ].pack("V") + "GPS!!".b + "\x00".b
    xmp = "XMP ".b + [ 4 ].pack("V") + "<x/>".b
    body = vp8x + image_chunks + exif + xmp
    dirty = "RIFF".b + [ body.bytesize + 4 ].pack("V") + "WEBP".b + body

    expect(Vips::Image.new_from_buffer(dirty, "").get_fields).to include("exif-data")
    clean = described_class.strip_webp_metadata(dirty)

    expect(riff_chunks(clean)).not_to include("EXIF", "XMP ")
    expect(clean).not_to include("GPS!!")
    expect(clean.byteslice(20).ord & 0x0C).to eq(0)
    expect(clean.byteslice(4, 4).unpack1("V")).to eq(clean.bytesize - 8)
    expect(Vips::Image.new_from_buffer(clean, "").width).to eq(8)
  end

  it "cuts an ICC profile (which can carry a name or device serial) out of the WebP container" do
    plain = described_class.strip_webp_metadata(
      Vips::Image.black(8, 8).add(50).cast(:uchar).bandjoin([ 50, 255 ]).webpsave_buffer(Q: 80)
    )
    chunks = plain.byteslice(12..)
    vp8x, image_chunks =
      if chunks.start_with?("VP8X".b)
        [ chunks.byteslice(0, 18).dup, chunks.byteslice(18..) ]
      else
        [ "VP8X".b + [ 10 ].pack("V") + [ 0, 0, 0, 0 ].pack("C4") + [ 7, 0, 0, 7, 0, 0 ].pack("C6"), chunks ]
      end
    vp8x.setbyte(8, vp8x.getbyte(8) | 0x20)
    iccp = "ICCP".b + [ 12 ].pack("V") + "Owner Synth1".b
    body = vp8x + iccp + image_chunks
    dirty = "RIFF".b + [ body.bytesize + 4 ].pack("V") + "WEBP".b + body

    clean = described_class.strip_webp_metadata(dirty)

    expect(riff_chunks(clean)).not_to include("ICCP")
    expect(clean).not_to include("Owner Synth1")
    expect(clean.byteslice(20).ord & 0x20).to eq(0)
    expect(Vips::Image.new_from_buffer(clean, "").width).to eq(8)
  end

  it "keeps every libvips loader but JPEG, PNG, WebP and HEIF blocked" do
    described_class.configure_vips!
    tiny = Vips::Image.black(10, 10).cast(:uchar)
    expect(Vips::Image.new_from_buffer(tiny.jpegsave_buffer, "").get("vips-loader")).to eq("jpegload_buffer")
    expect { Vips::Image.new_from_buffer(tiny.tiffsave_buffer, "") }.to raise_error(Vips::Error)
    expect { Vips::Image.new_from_buffer(tiny.gifsave_buffer, "") }.to raise_error(Vips::Error)
    # A TIFF wearing a JPEG name never reaches a loader.
    expect(refusal_code(tiny.tiffsave_buffer, "image/jpeg")).to eq("not_a_photo")
  end

  it "processes a WebP upload" do
    webp = Vips::Image.black(900, 300).add(70).cast(:uchar).bandjoin([ 20, 200 ]).webpsave_buffer
    result = process(webp, "image/webp")
    expect(result.content_type).to eq("image/webp")
    expect(result.variants.map { |v| [ v.width, v.height ] }).to eq([ [ 480, 160 ], [ 900, 300 ], [ 900, 300 ] ])
  end

  it "decodes the file once and shrinks the smaller sizes from it" do
    expect(Vips::Image).to receive(:thumbnail_buffer).once.and_call_original
    process(jpeg_bytes(width: 3000, height: 1000), "image/jpeg")
  end

  it "auto-rotates from the EXIF orientation before stripping it" do
    result = process(jpeg_with_gps(width: 60, height: 20, orientation: 6), "image/jpeg")
    expect([ result.width, result.height ]).to eq([ 20, 60 ])
  end

  it "processes a PNG and never upscales a small photo" do
    result = process(png_bytes(width: 32, height: 24), "image/png")
    expect(result.content_type).to eq("image/png")
    expect(result.variants.map { |v| [ v.width, v.height ] }.uniq).to eq([ [ 32, 24 ] ])
  end

  it "caps an oversized photo's long side at each size" do
    result = process(jpeg_bytes(width: 3000, height: 1000), "image/jpeg")
    expect(result.variants.to_h { |v| [ v.name, [ v.width, v.height ] ] })
      .to eq("thumb" => [ 480, 160 ], "medium" => [ 1200, 400 ], "large" => [ 2400, 800 ])
    expect([ result.width, result.height ]).to eq([ 2400, 800 ])
  end

  it "packs the medium size, the one phones show, tighter than the others" do
    noise = Vips::Image.gaussnoise(1200, 800, sigma: 30, mean: 128).cast(:uchar).pngsave_buffer
    medium = process(noise, "image/png").variants.to_h { |v| [ v.name, v.bytes.bytesize ] }
    # Same pixels (the original is 1200 wide), so only the quality differs.
    expect(medium["medium"]).to be < medium["large"] * 0.85
  end

  it "refuses a decompression bomb from its header, before decoding" do
    bomb = png_bomb
    expect(bomb.bytesize).to be < 1_000
    expect(Vips::Image).not_to receive(:thumbnail_buffer)
    expect(refusal_code(bomb, "image/png")).to eq("too_many_pixels")
  end

  it "refuses polyglots: a ZIP appended to a JPEG, or script inside it" do
    expect(refusal_code(jpeg_zip_polyglot, "image/jpeg")).to eq("hidden_content")
    expect(refusal_code(jpeg_with_script, "image/jpeg")).to eq("hidden_content")
    expect(refusal_code("%PDF-1.4\n".b + jpeg_bytes, "image/jpeg")).to eq("not_a_photo")
  end

  it "refuses wrong magic bytes and a type that doesn't match the declared one" do
    expect(refusal_code("just some text pretending to be a photo".b, "image/jpeg")).to eq("not_a_photo")
    expect(refusal_code("<svg xmlns='http://www.w3.org/2000/svg'></svg>".b, "image/png")).to eq("not_a_photo")
    expect(refusal_code(png_bytes, "image/jpeg")).to eq("type_mismatch")
    expect(refusal_code(jpeg_bytes, "image/webp")).to eq("type_mismatch")
  end

  it "refuses a truncated photo and anything over the size limit" do
    expect(refusal_code(jpeg_bytes(width: 200, height: 200).byteslice(0, 300), "image/jpeg")).to eq("unreadable")
    stub_const("MediaUpload::MAX_BYTE_SIZE", 100)
    expect(refusal_code(jpeg_bytes, "image/jpeg")).to eq("too_large_file")
  end

  it "words every refusal as a plain sentence" do
    described_class::MESSAGES.each_value do |message|
      expect(message).to match(/\A[A-Z].*\.\z/)
      expect(message).not_to match(/\b[a-z]+_[a-z_]+\b/)
    end
  end
end
