require "rails_helper"

RSpec.describe ApplicantDocumentVerifier do
  # Build a minimal valid ZIP container with Central Directory + EOCD (uncompressed/stored entries).
  def build_minimal_zip(entries, override_uncompressed_size: nil)
    local_parts = +"".b
    cd_parts = +"".b
    offset = 0

    entries.each do |name, data|
      name_bytes = name.to_s.b
      data_bytes = data.to_s.b
      crc = Zlib.crc32(data_bytes)
      comp_size = data_bytes.bytesize
      uncomp_size = override_uncompressed_size || data_bytes.bytesize

      local_header = [
        0x04034b50, 20, 0, 0, 0, 0, crc, comp_size, uncomp_size, name_bytes.bytesize, 0
      ].pack("VvvvvvVVVvv")
      local_parts << local_header << name_bytes << data_bytes

      cd_header = [
        0x02014b50, 20, 20, 0, 0, 0, 0, crc, comp_size, uncomp_size,
        name_bytes.bytesize, 0, 0, 0, 0, 0, offset
      ].pack("VvvvvvvVVVvvvvvVV")
      cd_parts << cd_header << name_bytes

      offset += local_header.bytesize + name_bytes.bytesize + data_bytes.bytesize
    end

    eocd = [
      0x06054b50, 0, 0, entries.size, entries.size, cd_parts.bytesize, offset, 0
    ].pack("VvvvvVVv")

    local_parts << cd_parts << eocd
  end

  def valid_docx_bytes
    build_minimal_zip(
      {
        "[Content_Types].xml" => "<Types/>",
        "word/document.xml" => "<w:document/>"
      }
    )
  end

  def valid_heic_bytes(brand: "heic")
    [ 24 ].pack("N") + "ftyp".b + brand.b + [ 0 ].pack("N") + "mif1heic".b
  end

  describe ".verify_bytes" do
    it "accepts valid PDF, DOCX, JPG, PNG, and HEIC magic bytes" do
      samples = [
        [ "resume.pdf", "application/pdf", "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n" ],
        [
          "resume.docx",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          valid_docx_bytes
        ],
        [ "photo.jpg", "image/jpeg", "\xFF\xD8\xFF\xE0\x00\x10JFIF".b ],
        [ "scan.png", "image/png", "\x89PNG\r\n\x1A\n\x00\x00\x00\rIHDR".b ],
        [ "iphone.heic", "image/heic", valid_heic_bytes(brand: "heic") ],
        [ "iphone-alt.heif", "image/heif", valid_heic_bytes(brand: "mif1") ]
      ]

      samples.each do |filename, mime, bytes|
        result = described_class.verify_bytes(bytes: bytes, filename: filename, declared_content_type: mime)
        expect(result.valid?).to eq(true), "Expected #{filename} to pass, got #{result.error_code}: #{result.error_message}"
        expect(result.sha256_checksum).to eq(Digest::SHA256.hexdigest(bytes))
        expect(result.byte_size).to eq(bytes.bytesize)
      end
    end

    it "rejects legacy .doc files and OLE2 magic bytes" do
      ole2 = "\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1legacy-word".b

      doc_res = described_class.verify_bytes(bytes: ole2, filename: "old.doc", declared_content_type: "application/msword")
      expect(doc_res.valid?).to be(false)
      expect(doc_res.error_code).to eq("disallowed_file_type")

      renamed_res = described_class.verify_bytes(
        bytes: ole2,
        filename: "disguised.pdf",
        declared_content_type: "application/pdf"
      )
      expect(renamed_res.valid?).to be(false)
      expect(renamed_res.error_code).to eq("disallowed_file_type")
    end

    it "rejects spoofed extensions, plain ZIP renamed to DOCX, MP4 renamed to HEIC, and zip bombs" do
      exe_as_pdf = described_class.verify_bytes(
        bytes: "MZ\x90\x00\x03\x00\x00\x00".b,
        filename: "malware.pdf",
        declared_content_type: "application/pdf"
      )
      expect(exe_as_pdf.valid?).to be(false)
      expect(exe_as_pdf.error_code).to eq("spoofed_file_content")

      html_as_jpg = described_class.verify_bytes(
        bytes: "<!doctype html><script>alert(1)</script>",
        filename: "xss.jpg",
        declared_content_type: "image/jpeg"
      )
      expect(html_as_jpg.valid?).to be(false)
      expect(html_as_jpg.error_code).to eq("spoofed_file_content")

      plain_zip_as_docx = described_class.verify_bytes(
        bytes: build_minimal_zip({ "hello.txt" => "plain zip" }),
        filename: "not-a-docx.docx",
        declared_content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      )
      expect(plain_zip_as_docx.valid?).to be(false)
      expect(plain_zip_as_docx.error_code).to eq("spoofed_file_content")

      mp4_as_heic = described_class.verify_bytes(
        bytes: [ 24 ].pack("N") + "ftyp".b + "isom".b + [ 0 ].pack("N") + "mp41avc1".b,
        filename: "video.heic",
        declared_content_type: "image/heic"
      )
      expect(mp4_as_heic.valid?).to be(false)
      expect(mp4_as_heic.error_code).to eq("spoofed_file_content")

      zip_bomb_docx = described_class.verify_bytes(
        bytes: build_minimal_zip(
          { "[Content_Types].xml" => "<Types/>", "word/document.xml" => "<w:document/>" },
          override_uncompressed_size: 200_000_000
        ),
        filename: "bomb.docx",
        declared_content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      )
      expect(zip_bomb_docx.valid?).to be(false)
      expect(zip_bomb_docx.error_code).to eq("spoofed_file_content")
    end

    it "rejects macro-enabled .docx files containing word/vbaProject.bin" do
      macro_docx = build_minimal_zip(
        {
          "[Content_Types].xml" => "<Types/>",
          "word/document.xml" => "<w:document/>",
          "word/vbaProject.bin" => "\xD0\xCF\x11\xE0macro-payload".b
        }
      )

      result = described_class.verify_bytes(
        bytes: macro_docx,
        filename: "resume-with-macros.docx",
        declared_content_type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      )
      expect(result.valid?).to be(false)
      expect(result.error_code).to eq("disallowed_file_type")
      expect(result.error_message).to match(/macro-enabled/i)
      expect(described_class.detect_mime_from_magic(macro_docx)).to be_nil
    end

    it "rejects empty and oversized (>10 MB) files" do
      empty = described_class.verify_bytes(bytes: "", filename: "empty.pdf", declared_content_type: "application/pdf")
      expect(empty.valid?).to be(false)
      expect(empty.error_code).to eq("invalid_file_size")

      oversized_meta = described_class.validate_declared_metadata(
        filename: "big.pdf",
        content_type: "application/pdf",
        byte_size: 10_485_761
      )
      expect(oversized_meta.valid?).to be(false)
      expect(oversized_meta.error_code).to eq("invalid_file_size")
    end
  end

  describe "PrivateDocumentStorage.sanitize_filename" do
    it "strips path traversal, quotes, CR/LF, and semicolons" do
      raw = "../../evil\r\n\";filename=pwned.pdf"
      sanitized = PrivateDocumentStorage.sanitize_filename(raw)
      expect(sanitized).not_to include("..")
      expect(sanitized).not_to include("/")
      expect(sanitized).not_to include("\r")
      expect(sanitized).not_to include("\n")
      expect(sanitized).not_to include('"')
      expect(sanitized).not_to include(";")
      expect(PrivateDocumentStorage.attachment_disposition(raw)).to start_with('attachment; filename="')
    end
  end
end
