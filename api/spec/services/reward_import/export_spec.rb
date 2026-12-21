require "rails_helper"
require "csv"
require "tempfile"

RSpec.describe RewardImport::Export do
  it "keeps both phone rows independent of a shared email that cannot identify either member" do
    shared = "shared@example.test"
    phones = [ demo_phone(1), demo_phone(2) ]
    phones.each { |phone| create_active_member!(phone).update!(email: shared) }

    Tempfile.create("rewards") do |file|
      csv = CSV.new(file)
      csv << [ "Member ID", "Phone", "Email", "Points", "SMS Consent", "SMS Consent Time",
               "Email Consent", "Email Consent Time", "Status" ]
      csv << [ "one", phones.first, nil, 10, nil, nil, nil, nil, "active" ]
      csv << [ "two", phones.last, nil, 20, nil, nil, nil, nil, "active" ]
      csv << [ "shared", nil, shared, 30, nil, nil, nil, nil, "active" ]
      file.flush

      export = described_class.new(file.path, described_class::MAPPING)
      rows = export.each.to_a
      expect(rows.pluck(:error, :conflict)).to eq([ [ nil, nil ], [ nil, nil ], [ nil, nil ] ])
      matches = RewardImport::Matches.new(rows, export.source)
      expect(rows.first(2).map { |row| matches.resolve(row).first.phone_e164 }).to eq(phones)
      expect(matches.resolve(rows.last)).to eq([ nil, nil, "ambiguous contact" ])
    end
  end
end
