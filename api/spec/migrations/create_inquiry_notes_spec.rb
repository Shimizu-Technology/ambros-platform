require "rails_helper"
require Rails.root.join("db/migrate/20261211160100_create_inquiry_notes")

# Slice I1 deploy safety: the old single notes box (inquiries.internal_notes) becomes each
# inquiry's first note, still encrypted, and the way down puts it back. DDL is transactional in
# PostgreSQL, so the example's transaction restores the schema afterwards.
RSpec.describe CreateInquiryNotes do
  let!(:branch) { Branch.create!(slug: "i1-mig-guam", name: "I1 Mig Guam", territory_code: "GU", timezone: "Pacific/Guam") }

  def migrate(direction)
    ActiveRecord::Migration.suppress_messages { described_class.new.migrate(direction) }
  end

  def inquiry!(notes)
    inquiry = Inquiry.create!(kind: "general", branch: branch, contact_name: "Synthetic Buyer",
                              contact_email: "buyer-#{SecureRandom.hex(3)}@example.test", message: "Synthetic message")
    inquiry.update_columns(internal_notes: notes, updated_at: Time.utc(2026, 12, 1, 9))
    inquiry
  end

  after { [ Inquiry, InquiryNote ].each(&:reset_column_information) }

  it "moves each inquiry's notes into the timeline as its first note, then puts them back on the way down" do
    migrate(:down)
    expect(ActiveRecord::Base.connection.table_exists?(:inquiry_notes)).to be(false)

    with_notes = inquiry!("Called the buyer on Monday.\nWaiting on a price list.")
    blank = inquiry!("   ")
    none = inquiry!(nil)

    migrate(:up)
    InquiryNote.reset_column_information

    notes = InquiryNote.order(:id).to_a
    expect(notes.size).to eq(1)
    expect(notes.first).to have_attributes(inquiry_id: with_notes.id, source: "imported", author_staff_user_id: nil,
                                           body: "Called the buyer on Monday.\nWaiting on a price list.",
                                           created_at: Time.utc(2026, 12, 1, 9))
    # Still encrypted at rest, and the old box is cleared (without touching updated_at).
    raw = ActiveRecord::Base.connection.select_values("SELECT body FROM inquiry_notes").join
    expect(raw).not_to include("price list")
    expect(Inquiry.where(id: [ with_notes.id, blank.id, none.id ]).pluck(:internal_notes)).to all(be_nil)
    expect(with_notes.reload.updated_at).to eq(Time.utc(2026, 12, 1, 9))

    migrate(:down)
    expect(ActiveRecord::Base.connection.table_exists?(:inquiry_notes)).to be(false)
    expect(with_notes.reload.internal_notes).to eq("Called the buyer on Monday.\nWaiting on a price list.")
    expect(none.reload.internal_notes).to be_nil

    migrate(:up)
  end

  it "on a retry, imports only text it hasn't imported yet (a note the old code saved meanwhile)" do
    inquiry = inquiry!("First box text")
    described_class.new.send(:move_notes_into_table)
    # The old code, still serving during the pre-deploy, saved the box again before the retry.
    inquiry.update_columns(internal_notes: "First box text\nAdded during the deploy")
    other = inquiry!("First box text")
    described_class.new.send(:move_notes_into_table)

    expect(InquiryNote.where(inquiry_id: inquiry.id).order(:id).map(&:body))
      .to eq([ "First box text", "First box text\nAdded during the deploy" ])
    expect(InquiryNote.where(inquiry_id: other.id).map(&:body)).to eq([ "First box text" ])
    expect(Inquiry.where(id: [ inquiry.id, other.id ]).pluck(:internal_notes)).to all(be_nil)
  end
end
