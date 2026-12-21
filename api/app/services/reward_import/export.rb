require "bigdecimal"
require "csv"
require "time"
require "yaml"

class RewardImport
  class Export
    MAPPING = Rails.root.join("config/rewards_import.yml")
    FIELDS = %w[member_id first_name last_name phone email balance lifetime joined sms_consent sms_at sms_text
                email_consent email_at email_text activity status attested_at expires_on].freeze
    OPTIONAL = %w[first_name last_name lifetime joined activity attested_at sms_text email_text expires_on].freeze
    REQUIRED = (FIELDS - OPTIONAL).freeze
    Invalid = Class.new(StandardError)
    MEMBER_ID = /\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}\z/
    attr_reader :source

    def initialize(path, mapping)
      @path = path
      config = YAML.safe_load_file(mapping)
      @source = config.fetch("source")
      @fractional = config.fetch("fractional_points", "reject")
      raise ArgumentError, "Invalid fractional_points option" unless %w[reject floor round].include?(@fractional)

      columns = config.fetch("columns")
      @columns = columns.compact
      unless source.is_a?(String) && source.match?(/\A[a-z0-9_]{1,50}\z/) &&
             (columns.keys - FIELDS).empty? && (REQUIRED - @columns.keys).empty? &&
             @columns.values.uniq.size == @columns.size &&
             @columns.values.all? { |name| name.is_a?(String) && name.present? }
        raise ArgumentError, "Invalid source or column mapping"
      end
    end

    def validate_headers!
      CSV.open(@path, "r:bom|utf-8", max_field_size: 4096) { |csv| indexes_for(csv.shift) }
    end

    # Two streaming passes so BOTH rows of a duplicate are held, even across chunks.
    # Keep only fingerprints, never whole records, between chunks.
    def each
      return enum_for(:each) unless block_given?

      duplicates = duplicate_lines
      rows do |row|
        row[:conflict] = "duplicate identity in file" if duplicates.include?(row[:line])
        yield row
      end
    end

    private

    def duplicate_lines
      seen = {}
      duplicates = Set.new
      enum_for(:rows).each_slice(250) do |chunk|
        valid = chunk.reject { |row| row[:error] }
        phones = {}
        ids_by_email = Hash.new { |hash, digest| hash[digest] = [] }
        # A phone-only row and a separate email-only row can still reach the same account.
        Matches.contact_scope(valid).pluck(:id, :phone_e164, :email_digest).each do |id, phone, email|
          phones[phone] = id if phone
          ids_by_email[email] << id if email
        end
        valid.each do |row|
          keys = [ row[:member_id], row[:phone], row[:email] ].each_with_index.filter_map do |value, index|
            Digest::SHA256.digest("#{index}:#{value}") if value.present?
          end
          keys << phones[row[:phone]]
          if row[:email]
            # A shared address is ambiguous. It cannot identify a phone row as a duplicate.
            ids = ids_by_email[ConsumerEmail.digest(row[:email])]
            keys << ids.first if ids.size == 1
          end
          keys.compact.uniq.each do |key|
            duplicates.merge([ seen[key], row[:line] ]) if seen.key?(key)
            seen[key] = row[:line]
          end
        end
      end
      duplicates
    end

    def indexes_for(header)
      unless header && header.uniq == header && (REQUIRED.map { |key| @columns.fetch(key) } - header).empty?
        raise ArgumentError, "Missing or duplicate CSV headers"
      end

      @columns.transform_values { |name| header.index(name) }.compact
    end

    def rows
      CSV.open(@path, "r:bom|utf-8", max_field_size: 4096) do |csv|
        header = csv.shift
        indexes = indexes_for(header)
        csv.each.with_index(2) do |cells, line|
          row = indexes.transform_values { |i| cells[i].to_s.strip.presence }.symbolize_keys
          row[:line] = line
          begin
            raise Invalid, "column count" if cells.length != header.length
            normalize!(row)
          rescue Invalid => e
            row[:error] = e.message
          end
          yield row
        end
      end
    end

    def points(raw, field)
      raise Invalid, "invalid #{field}" unless raw&.match?(/\A\d{1,10}(?:\.\d+)?\z/)

      value = BigDecimal(raw)
      raise Invalid, "invalid #{field}" if @fractional == "reject" && !value.frac.zero?

      whole = @fractional == "round" ? value.round(0, BigDecimal::ROUND_HALF_UP).to_i : value.floor
      raise Invalid, "invalid #{field}" if whole > 2_147_483_647

      whole
    end

    def normalize!(row)
      row[:input_points] = row[:balance] = points(row[:balance], :balance)
      row[:phone] = ConsumerPhone.normalize(row[:phone]) || raise(Invalid, "invalid phone") if row[:phone]
      row[:email] = ConsumerEmail.normalize(row[:email]) || raise(Invalid, "invalid email") if row[:email]
      raise Invalid, "missing contact" unless row[:phone] || row[:email]
      raise Invalid, "invalid member id" unless row[:member_id]&.match?(MEMBER_ID)
      raise Invalid, "inactive status" unless row[:status] == "active"

      points(row[:lifetime], :lifetime) if row[:lifetime]
      %i[joined expires_on].each do |key|
        next unless row[key]

        raise Invalid, "invalid #{key}" unless row[key].match?(/\A\d{4}-\d\d-\d\d\z/)
        row[key] = Date.iso8601(row[key])
      end
      %i[activity attested_at sms_at email_at].each do |key|
        next unless row[key]

        raise Invalid, "invalid #{key}" unless row[key].match?(/(?:Z|[+-]\d\d:\d\d)\z/)
        row[key] = Time.iso8601(row[key])
        raise Invalid, "future #{key}" if row[key].future?
      end
      ConsentEvent::CHANNELS.each do |channel|
        flag = row[:"#{channel}_consent"]
        at = row[:"#{channel}_at"]
        contact = channel == "sms" ? row[:phone] : row[:email]
        next if flag.nil? && at.nil?
        next if flag == "no" && (!at || contact)
        next if flag == "yes" && contact && at && row[:"#{channel}_text"]

        raise Invalid, "invalid #{channel} consent"
      end
    rescue ArgumentError
      raise Invalid, "invalid date or timestamp"
    end
  end
end
