require "digest"

class ApplicantDocumentVerifier
  MAX_BYTE_SIZE = PrivateDocumentStorage::MAX_BYTE_SIZE
  MIN_BYTE_SIZE = PrivateDocumentStorage::MIN_BYTE_SIZE

  ALLOWED_EXTENSIONS = {
    ".pdf" => {
      canonical_extension: "pdf",
      canonical_mime: "application/pdf",
      accepted_mimes: %w[application/pdf]
    },
    ".docx" => {
      canonical_extension: "docx",
      canonical_mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      accepted_mimes: %w[application/vnd.openxmlformats-officedocument.wordprocessingml.document]
    },
    ".jpg" => {
      canonical_extension: "jpg",
      canonical_mime: "image/jpeg",
      accepted_mimes: %w[image/jpeg]
    },
    ".jpeg" => {
      canonical_extension: "jpg",
      canonical_mime: "image/jpeg",
      accepted_mimes: %w[image/jpeg]
    },
    ".png" => {
      canonical_extension: "png",
      canonical_mime: "image/png",
      accepted_mimes: %w[image/png]
    },
    ".heic" => {
      canonical_extension: "heic",
      canonical_mime: "image/heic",
      accepted_mimes: %w[image/heic image/heif]
    },
    ".heif" => {
      canonical_extension: "heif",
      canonical_mime: "image/heif",
      accepted_mimes: %w[image/heif image/heic]
    }
  }.freeze

  ALLOWED_CONTENT_TYPES = %w[
    application/pdf
    application/vnd.openxmlformats-officedocument.wordprocessingml.document
    image/jpeg
    image/png
    image/heic
    image/heif
  ].freeze

  HEIC_BRANDS = %w[heic heix hevc hevx mif1 msf1].freeze
  DOCX_REQUIRED_ENTRIES = %w[[Content_Types].xml word/document.xml].freeze
  MAX_ZIP_ENTRIES = 2_000
  MAX_ZIP_UNCOMPRESSED_BYTES = 100_000_000

  OLE2_MAGIC = "\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1".b.freeze
  PDF_MAGIC = "%PDF-".b.freeze
  PNG_MAGIC = "\x89PNG\r\n\x1A\n".b.freeze
  JPEG_MAGIC = "\xFF\xD8\xFF".b.freeze
  ZIP_LOCAL_MAGIC = "PK\x03\x04".b.freeze
  ZIP_EOCD_MAGIC = "PK\x05\x06".b.freeze
  ZIP_CD_MAGIC = "PK\x01\x02".b.freeze

  MetadataResult = Struct.new(
    :valid?,
    :sanitized_filename,
    :extension,
    :content_type,
    :byte_size,
    :error_code,
    :error_message,
    keyword_init: true
  )

  VerificationResult = Struct.new(
    :valid?,
    :content_type,
    :extension,
    :byte_size,
    :sha256_checksum,
    :error_code,
    :error_message,
    keyword_init: true
  )

  class << self
    def validate_declared_metadata(filename:, content_type:, byte_size:)
      sanitized = PrivateDocumentStorage.sanitize_filename(filename)
      ext = File.extname(sanitized).downcase

      if ext == ".doc"
        return invalid_metadata(
          "disallowed_file_type",
          "Legacy .doc files are not accepted. Please upload a PDF, DOCX, JPG, PNG, or HEIC file."
        )
      end

      spec = ALLOWED_EXTENSIONS[ext]
      if spec.nil?
        return invalid_metadata(
          "disallowed_file_type",
          "Unsupported file format. Please upload a PDF, DOCX, JPG, PNG, or HEIC file."
        )
      end

      normalized_mime = content_type.to_s.strip.downcase.split(";").first.to_s.strip
      if normalized_mime.blank?
        normalized_mime = spec[:canonical_mime]
      end

      unless spec[:accepted_mimes].include?(normalized_mime)
        return invalid_metadata(
          "content_type_mismatch",
          "File content type does not match its extension. Please upload a valid PDF, DOCX, JPG, PNG, or HEIC file."
        )
      end

      parsed_size = parse_byte_size(byte_size)
      if parsed_size.nil? || parsed_size < MIN_BYTE_SIZE || parsed_size > MAX_BYTE_SIZE
        return invalid_metadata(
          "invalid_file_size",
          "Uploaded file must be between 1 byte and 10 MB."
        )
      end

      MetadataResult.new(
        valid?: true,
        sanitized_filename: sanitized,
        extension: spec[:canonical_extension],
        content_type: normalized_mime,
        byte_size: parsed_size
      )
    end

    def verify_bytes(bytes:, filename:, declared_content_type:)
      binary = bytes.to_s.b
      size = binary.bytesize

      if size < MIN_BYTE_SIZE || size > MAX_BYTE_SIZE
        return invalid_verification(
          "invalid_file_size",
          "Uploaded file must be between 1 byte and 10 MB."
        )
      end

      meta = validate_declared_metadata(
        filename: filename,
        content_type: declared_content_type,
        byte_size: size
      )
      unless meta.valid?
        return invalid_verification(meta.error_code, meta.error_message)
      end

      if binary.start_with?(OLE2_MAGIC)
        return invalid_verification(
          "disallowed_file_type",
          "Legacy .doc files are not accepted. Please upload a PDF, DOCX, JPG, PNG, or HEIC file."
        )
      end

      if meta.extension == "docx" && inspect_docx(binary) == :macro_enabled
        return invalid_verification(
          "disallowed_file_type",
          "Macro-enabled Word documents are not accepted. Please upload a standard PDF or DOCX file without macros."
        )
      end

      detected_mime = detect_mime_from_magic(binary, declared_mime: meta.content_type)
      spec = ALLOWED_EXTENSIONS[".#{meta.extension}"] || ALLOWED_EXTENSIONS[File.extname(meta.sanitized_filename).downcase]

      if detected_mime.nil? || spec.nil? || !spec[:accepted_mimes].include?(detected_mime)
        return invalid_verification(
          "spoofed_file_content",
          "File contents do not match an accepted PDF, DOCX, JPG, PNG, or HEIC document."
        )
      end

      VerificationResult.new(
        valid?: true,
        content_type: detected_mime,
        extension: meta.extension,
        byte_size: size,
        sha256_checksum: Digest::SHA256.hexdigest(binary)
      )
    end

    def detect_mime_from_magic(binary, declared_mime: nil)
      return "application/pdf" if valid_pdf?(binary)
      return "image/png" if binary.start_with?(PNG_MAGIC)
      return "image/jpeg" if binary.start_with?(JPEG_MAGIC)
      return (declared_mime == "image/heif" ? "image/heif" : "image/heic") if valid_heic?(binary)
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document" if valid_docx?(binary)

      nil
    end

    private

    def parse_byte_size(raw)
      return raw if raw.is_a?(Integer)
      return nil unless raw.is_a?(String) && /\A\d+\z/.match?(raw.strip)

      raw.strip.to_i
    end

    def valid_pdf?(binary)
      binary.bytesize >= 8 && binary.start_with?(PDF_MAGIC)
    end

    def valid_heic?(binary)
      return false if binary.bytesize < 16
      return false unless binary.byteslice(4, 4) == "ftyp".b

      box_size = binary.byteslice(0, 4).unpack1("N")
      effective_end = [ box_size, binary.bytesize, 128 ].min
      return false if effective_end < 12

      major_brand = binary.byteslice(8, 4).to_s.downcase
      return true if HEIC_BRANDS.include?(major_brand)

      offset = 16
      while offset + 4 <= effective_end
        brand = binary.byteslice(offset, 4).to_s.downcase
        return true if HEIC_BRANDS.include?(brand)

        offset += 4
      end

      false
    end

    def valid_docx?(binary)
      inspect_docx(binary) == :valid
    end

    def inspect_docx(binary)
      return :invalid unless binary.start_with?(ZIP_LOCAL_MAGIC)
      return :invalid if binary.bytesize < 22

      search_window_start = [ binary.bytesize - 65_557, 0 ].max
      eocd_index = binary.rindex(ZIP_EOCD_MAGIC)
      return :invalid if eocd_index.nil? || eocd_index < search_window_start
      return :invalid if eocd_index + 22 > binary.bytesize

      total_entries = binary.byteslice(eocd_index + 10, 2).unpack1("v")
      cd_size = binary.byteslice(eocd_index + 12, 4).unpack1("V")
      cd_offset = binary.byteslice(eocd_index + 16, 4).unpack1("V")

      return :invalid if total_entries == 0 || total_entries > MAX_ZIP_ENTRIES
      return :invalid if cd_offset + cd_size > eocd_index

      found_entries = Set.new
      has_macro_project = false
      total_uncompressed = 0
      cursor = cd_offset
      cd_end = cd_offset + cd_size

      total_entries.times do
        return :invalid if cursor + 46 > cd_end
        return :invalid unless binary.byteslice(cursor, 4) == ZIP_CD_MAGIC

        uncompressed_size = binary.byteslice(cursor + 24, 4).unpack1("V")
        total_uncompressed += uncompressed_size
        return :invalid if total_uncompressed > MAX_ZIP_UNCOMPRESSED_BYTES

        name_len, extra_len, comment_len = binary.byteslice(cursor + 28, 6).unpack("vvv")
        entry_end = cursor + 46 + name_len + extra_len + comment_len
        return :invalid if entry_end > cd_end

        entry_name = binary.byteslice(cursor + 46, name_len).force_encoding("UTF-8")
        if entry_name.valid_encoding?
          normalized_entry = entry_name.tr("\\", "/").downcase
          if normalized_entry == "word/vbaproject.bin" || normalized_entry.end_with?("/vbaproject.bin")
            has_macro_project = true
          end
          found_entries << entry_name if DOCX_REQUIRED_ENTRIES.include?(entry_name)
        end

        cursor = entry_end
      end

      return :macro_enabled if has_macro_project

      DOCX_REQUIRED_ENTRIES.all? { |required| found_entries.include?(required) } ? :valid : :invalid
    end

    def invalid_metadata(code, message)
      MetadataResult.new(valid?: false, error_code: code, error_message: message)
    end

    def invalid_verification(code, message)
      VerificationResult.new(valid?: false, error_code: code, error_message: message)
    end
  end
end
