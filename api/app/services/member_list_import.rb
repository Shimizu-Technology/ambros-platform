require "csv"

# Slice N4: a manual list, from a CSV only. Columns (header row, any order, case ignored):
#   email, phone        at least one; matched to an existing member by the keyed HMAC of the
#                       address or number (ConsentEvent.contact_hmac), never stored
#   consent_source      required on every row: where this person said yes (for example "Night
#                       market sign-up sheet, Nov 2026")
#
# Only members are added. A row that matches nobody is refused and counted ("not_a_member"):
# contacts who aren't members can't be emailed in this slice. A row without a consent source, or
# with nothing to match on, is refused too. The list keeps the member ids and consent sources; the
# file itself, and every phone and email in it, is dropped when this returns.
module MemberListImport
  MAX_ROWS = 5_000
  MAX_BYTES = 1_000_000
  REFUSAL_WORDS = {
    "not_a_member" => "Not a Rewards member",
    "no_consent_source" => "No consent source",
    "nothing_to_match" => "No email or phone",
    "duplicate" => "Same member twice in the file"
  }.freeze

  class Invalid < StandardError; end

  Result = Data.define(:list, :rows_total, :matched, :refused)

  module_function

  def import!(name:, csv:, staff_user:)
    # The size is checked before anything is read into memory.
    raise Invalid, "That file is too big. Keep it under 1 MB." if csv.respond_to?(:size) && csv.size > MAX_BYTES

    text = csv.respond_to?(:read) ? csv.read(MAX_BYTES + 1).to_s : csv.to_s
    raise Invalid, "Choose a CSV file." if text.strip.empty?
    raise Invalid, "That file is too big. Keep it under 1 MB." if text.bytesize > MAX_BYTES

    rows = parse(text)
    raise Invalid, "That file has more than #{MAX_ROWS} rows. Split it into smaller files." if rows.size > MAX_ROWS

    index = member_index
    refused = Hash.new(0)
    matched = {}
    rows.each do |row|
      source = row["consent_source"].to_s.strip.first(MemberListEntry::CONSENT_SOURCE_MAX)
      email_hmac = ConsentEvent.contact_hmac("email", row["email"].to_s.strip.presence)
      phone = ConsumerPhone.normalize(row["phone"].to_s)
      phone_hmac = ConsentEvent.contact_hmac("sms", phone)
      next refused["nothing_to_match"] += 1 if email_hmac.nil? && phone_hmac.nil?
      next refused["no_consent_source"] += 1 if source.empty?

      account_id = index[email_hmac] || index[phone_hmac]
      next refused["not_a_member"] += 1 if account_id.nil?
      next refused["duplicate"] += 1 if matched.key?(account_id)

      matched[account_id] = source
    end

    list = MemberList.transaction do
      created = MemberList.create!(name: name, created_by_staff_user: staff_user, rows_total: rows.size,
                                   matched_count: matched.size, refused_counts: refused.to_h)
      now = Time.current
      matched.each_slice(1000) do |slice|
        MemberListEntry.insert_all!(slice.map do |id, source|
          { member_list_id: created.id, consumer_account_id: id, consent_source: source, created_at: now }
        end)
      end
      created
    end
    Result.new(list: list, rows_total: rows.size, matched: matched.size, refused: refused.to_h)
  end

  def parse(text)
    table = CSV.parse(text.sub(/\A\xEF\xBB\xBF/, ""), headers: true, header_converters: ->(h) { h.to_s.strip.downcase.tr(" ", "_") })
    headers = table.headers.compact
    unless headers.include?("consent_source") && (headers.include?("email") || headers.include?("phone"))
      raise Invalid, "The first row must name the columns: email and/or phone, and consent_source."
    end

    table.map(&:to_h)
  rescue CSV::MalformedCSVError
    raise Invalid, "That file isn't a CSV we can read. Save it as CSV and try again."
  end

  # { contact HMAC => account id } for every open member, from their current email and phone.
  def member_index
    index = {}
    ConsumerAccount.open_accounts.in_batches(of: 1000) do |batch|
      batch.pluck(:id, :email, :phone_e164).each do |id, email, phone|
        email_hmac = ConsentEvent.contact_hmac("email", email)
        phone_hmac = ConsentEvent.contact_hmac("sms", phone)
        index[email_hmac] ||= id if email_hmac
        index[phone_hmac] ||= id if phone_hmac
      end
    end
    index
  end
end
