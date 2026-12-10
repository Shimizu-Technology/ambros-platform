require "vips"
require "zlib"

# Small fixture images for the photo upload specs (slice M1), built with libvips at test time so
# no binary files live in the repo. Every value is synthetic.
module MediaFixtureHelper
  # A JPEG whose EXIF carries a GPS position (13°28'N, a synthetic point) and, optionally, an
  # orientation tag.
  def jpeg_with_gps(width: 40, height: 30, orientation: nil)
    image = Vips::Image.black(width, height).add(90).cast(:uchar).bandjoin([ 60, 120 ]).copy
    image.set_type(Vips::BLOB_TYPE, "exif-data", exif_with_gps)
    image.set_type(GObject::GINT_TYPE, "orientation", orientation) if orientation
    image.jpegsave_buffer
  end

  def jpeg_bytes(width: 40, height: 30)
    Vips::Image.black(width, height).add(120).cast(:uchar).bandjoin([ 80, 40 ]).jpegsave_buffer
  end

  def png_bytes(width: 32, height: 24)
    Vips::Image.black(width, height).add(200).cast(:uchar).bandjoin([ 10, 10, 255 ]).pngsave_buffer
  end

  # A valid PNG header claiming huge dimensions, with almost no pixel data: a decompression bomb
  # is refused from the header alone, before anything is decoded.
  def png_bomb(width: 60_000, height: 60_000)
    ihdr = [ width, height, 8, 0, 0, 0, 0 ].pack("NNCCCCC")
    idat = Zlib::Deflate.deflate("\x00".b * 64)
    "\x89PNG\r\n\x1A\n".b + png_chunk("IHDR", ihdr) + png_chunk("IDAT", idat) + png_chunk("IEND", "")
  end

  # A JPEG with a ZIP archive appended (a polyglot: image viewers and unzip both open it).
  def jpeg_zip_polyglot
    entry = "hello.txt".b
    data = "synthetic".b
    local = "PK\x03\x04".b + [ 10, 0, 0, 0, 0, Zlib.crc32(data), data.bytesize, data.bytesize, entry.bytesize, 0 ].pack("vvvvvVVVvv") + entry + data
    central = "PK\x01\x02".b + [ 10, 10, 0, 0, 0, 0, Zlib.crc32(data), data.bytesize, data.bytesize, entry.bytesize, 0, 0, 0, 0, 0, 0 ].pack("vvvvvvVVVvvvvvVV") + entry
    eocd = "PK\x05\x06".b + [ 0, 0, 1, 1, central.bytesize, local.bytesize, 0 ].pack("vvvvVVv")
    jpeg_bytes + local + central + eocd
  end

  def jpeg_with_script
    jpeg_bytes + "<script>alert(1)</script>".b
  end

  # Field names of everything libvips reads from a file, for "was the metadata stripped" checks.
  def vips_fields(bytes)
    Vips::Image.new_from_buffer(bytes, "").get_fields
  end

  private

  def png_chunk(type, data)
    [ data.bytesize ].pack("N") + type.b + data.b + [ Zlib.crc32(type.b + data.b) ].pack("N")
  end

  # Little-endian TIFF: IFD0 holds only a GPSInfo pointer; the GPS IFD holds LatitudeRef "N" and
  # Latitude 13/1 28/1 0/1.
  def exif_with_gps
    le16 = ->(v) { [ v ].pack("v") }
    le32 = ->(v) { [ v ].pack("V") }
    gps_offset = 8 + 2 + 12 + 4
    rationals_offset = gps_offset + 2 + (2 * 12) + 4
    tiff = +"II*\x00".b + le32.(8)
    tiff << le16.(1) << le16.(0x8825) << le16.(4) << le32.(1) << le32.(gps_offset) << le32.(0)
    tiff << le16.(2)
    tiff << le16.(1) << le16.(2) << le32.(2) << "N\x00\x00\x00".b
    tiff << le16.(2) << le16.(5) << le32.(3) << le32.(rationals_offset)
    tiff << le32.(0)
    [ 13, 1, 28, 1, 0, 1 ].each { |value| tiff << le32.(value) }
    "Exif\x00\x00".b + tiff
  end
end

RSpec.configure do |config|
  config.include MediaFixtureHelper
  config.after do
    PublicMediaStorage.adapter = nil
  end
end
