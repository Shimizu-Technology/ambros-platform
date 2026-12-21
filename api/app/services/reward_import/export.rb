require "csv"
require "time"
require "yaml"

class RewardImport
  class Export
    MAPPING = Rails.root.join("config/rewards_import.yml")
    FIELDS = %w[member_id first_name last_name phone email balance lifetime joined sms_consent sms_at sms_text
                email_consent email_at email_text activity status attested_at].freeze
    Invalid = Class.new(StandardError)
    MEMBER_ID = /\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}\z/
    attr_reader :source

    def initialize(path, mapping)
      @path = path
      config = YAML.safe_load_file(mapping)
      @source = config.fetch("source")
      @columns = config.fetch("columns")
      unless source.is_a?(String) && source.match?(/\A[a-z0-9_]{1,50}\z/) &&
             @columns.keys.sort == FIELDS.sort && @columns.values.uniq.size == FIELDS.size &&
             @columns.values.all? { |name| name.is_a?(String) && name.present? }
        raise ArgumentError, "Invalid source or column mapping"
      end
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
        emails = {}
        # A phone-only row and a separate email-only row can still reach the same account.
        Matches.contact_scope(valid).pluck(:id, :phone_e164, :email_digest).each do |id, phone, email|
          phones[phone] = id if phone
          emails[email] = id if email
        end
        chunk.each do |row|
          keys = [ row[:member_id], row[:phone], row[:email] ].each_with_index.filter_map do |value, index|
            Digest::SHA256.digest("#{index}:#{value}") if value.present?
          end
          keys << phones[row[:phone]]
          keys << emails[ConsumerEmail.digest(row[:email])] if row[:email]
          keys.compact.uniq.each do |key|
            duplicates.merge([ seen[key], row[:line] ]) if seen.key?(key)
            seen[key] = row[:line]
          end
        end
      end
      duplicates
    end

    def rows
      CSV.open(@path, "r:bom|utf-8", max_field_size: 4096) do |csv|
        header = csv.shift
        unless header && header.uniq == header && (@columns.values - header).empty?
          raise ArgumentError, "Missing or duplicate CSV headers"
        end

        indexes = @columns.transform_values { |name| header.index(name) }
        csv.each.with_index(2) do |cells, line|
          row = indexes.transform_values { |i| cells[i].to_s.strip.presence }.symbolize_keys
          row[:line] = line
          row[:input_points] = row[:balance].to_i if row[:balance]&.match?(/\A\d{1,10}\z/)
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

    def normalize!(row)
      row[:phone] = ConsumerPhone.normalize(row[:phone]) || raise(Invalid, "invalid phone") if row[:phone]
      row[:email] = ConsumerEmail.normalize(row[:email]) || raise(Invalid, "invalid email") if row[:email]
      raise Invalid, "missing contact" unless row[:phone] || row[:email]
      raise Invalid, "invalid member id" unless row[:member_id]&.match?(MEMBER_ID)
      raise Invalid, "inactive status" unless row[:status] == "active"

      %i[balance lifetime].each do |key|
        raise Invalid, "invalid #{key}" unless row[key]&.match?(/\A\d{1,10}\z/) && row[key].to_i <= 2_147_483_647

        row[key] = row[key].to_i
      end
      raise Invalid, "invalid join date" unless row[:joined]&.match?(/\A\d{4}-\d\d-\d\d\z/) && Date.iso8601(row[:joined])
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
