require "csv"
require "time"
require "yaml"

class RewardImport
  class Export
    MAPPING = Rails.root.join("config/rewards_import.yml")
    FIELDS = %w[member_id first_name last_name phone email balance lifetime joined sms_consent sms_at sms_text
                email_consent email_at email_text activity status attested_at].freeze
    Invalid = Class.new(StandardError)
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

      counts = Hash.new(0)
      rows { |row| fingerprints(row).each { |key| counts[key] += 1 } }
      rows do |row|
        row[:conflict] = "duplicate identity in file" if fingerprints(row).any? { |key| counts[key] > 1 }
        yield row
      end
    end

    private

    def fingerprints(row)
      [ row[:member_id], row[:phone], row[:email] ].each_with_index.filter_map do |value, index|
        Digest::SHA256.digest("#{index}:#{value}") if value.present?
      end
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
      raise Invalid, "invalid member id" unless row[:member_id]&.match?(/\A[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}\z/)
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
