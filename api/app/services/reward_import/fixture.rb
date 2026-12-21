require "csv"

class RewardImport
  module Fixture
    def self.write(io, count:)
      raise ArgumentError, "Choose 1 to 80000 rows" unless (1..80_000).cover?(count)

      csv = CSV.new(io)
      columns = YAML.safe_load_file(Export::MAPPING).fetch("columns")
      csv << Export::FIELDS.map { |key| columns.fetch(key) }
      at = "2024-01-01T12:00:00+10:00"
      count.times do |i|
        phone = format("+1%03d55501%02d", 200 + i / 100, i % 100)
        csv << [ "demo-#{i}", "Demo", "Member #{i}", phone, "member#{i}@example.test", i % 500, 500,
                 "2024-01-01", "yes", at, "Send me demo offers by text.", "no", at, nil, at, "active", at, nil ]
      end
    end
  end
end
