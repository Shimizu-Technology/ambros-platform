require "rails_helper"

RSpec.describe RewardQrCardCsvBuilder do
  let(:batch) do
    RewardQrBatch.new(public_reference: "QRB-SPEC0001", points_value: 25, expires_at: Time.utc(2027, 3, 1, 13, 59, 59))
  end
  let(:card) { RewardQrCardPdfBuilder::Card.new(serial: 1, url: "https://api.example.test/s/ABC", display_code: "ABCD-EFGH") }

  it "writes a header and one quoted row per card, with the Guam last day" do
    lines = described_class.build(batch: batch, brand_name: "Spec Lager", cards: [ card ]).split("\r\n")
    expect(lines).to eq([
      '"Card number","QR link","Typed code","Points","Brand","Last day (Guam)","Batch"',
      '"1","https://api.example.test/s/ABC","ABCD-EFGH","25","Spec Lager","2027-03-01","QRB-SPEC0001"'
    ])
  end

  it "never lets a brand name run as a spreadsheet formula, and escapes quotes" do
    row = described_class.build(batch: batch, brand_name: "=HYPERLINK(\"x\")", cards: [ card ]).split("\r\n").last
    expect(row).to include('"\'=HYPERLINK(""x"")"')
  end
end
