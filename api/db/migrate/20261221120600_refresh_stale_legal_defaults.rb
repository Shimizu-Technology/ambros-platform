# Three legal texts still carry starting wording that is now wrong. Each is replaced only on a row
# whose text is still exactly that starting wording, so staff edits are never overwritten:
#
#   privacy_markdown                 the first Ambros privacy text said visitors' age status is kept
#                                    in an age cookie. Neither site sets one (spec v8 §4.0, v9 §4.0b).
#   current_official_rules_markdown  the free mail-in entry said "[Mailing address to be confirmed
#                                    by Ambros before launch]". It now names the Guam headquarters
#                                    mailing address from the Islands screen, the one promotions'
#                                    free-entry text uses, or where to find it when that's empty.
#   current_terms_markdown           gains a "Contact us" section naming the member support contact.
#
# Each replaced text gets a new "Last updated" stamp. One audit entry records what changed, with the
# previous text and stamp, so `down` can put back exactly what `up` replaced (and only where the
# text is still what `up` wrote).
class RefreshStaleLegalDefaults < ActiveRecord::Migration[8.1]
  ACTION = "site_settings.legal_defaults_refreshed".freeze
  RESTORE_ACTION = "site_settings.legal_defaults_restored".freeze
  DEFAULT_SUPPORT_EMAIL = "info@ambrosguam.com".freeze
  MAILING_FALLBACK = "the Ambros Inc. headquarters mailing address listed on the Ambros Inc. website".freeze

  OLD_AMBROS_PRIVACY = <<~MARKDOWN.strip
    # Privacy Policy

    Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

    ## Age Verification Cookies

    Age verification status is stored in a host-only cookie (`ambros_age` or `cg_age`) without retaining your date of birth.
  MARKDOWN

  NEW_AMBROS_PRIVACY = <<~MARKDOWN.strip
    # Privacy Policy

    Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

    ## Age checks

    The Ambros Inc. site has no age check and sets no age cookie. Current Guam checks age once, when a member joins Rewards, and never keeps the date of birth.
  MARKDOWN

  TERMS_BODY = <<~MARKDOWN.strip
    # Who can join

    Current Guam Rewards is for Guam residents 21 and older. We check your date of birth once, when you join, and we don’t keep it. Employees of Ambros Inc., its suppliers, agencies and retail licensees, and people in their households, can’t join.

    # Points

    Each code from a participating 12-pack adds points to your account once. Points can’t be sold or transferred, and have no cash value.

    # Rewards and pickup

    Merch is picked up at one of our partner stores. Bring a valid 21+ photo ID and your pickup code. Staff check your ID before handing anything over. A pickup is held for 7 days after its pickup window. If it expires, or you cancel it, the item goes back to inventory and your points are refunded.

    # Drops and prize drawings

    Drops have a release time, a per-member limit and limited stock. Prize drawings run under their own [Official Rules](/rules), including a free way to enter, which are published before any live drawing.

    # Responsible marketing

    Current Guam follows the responsible marketing principles of the International Alliance for Responsible Drinking (IARD). Please enjoy responsibly, and never drink and drive.
  MARKDOWN

  TERMS_CHANGES = <<~MARKDOWN.strip
    # Changes

    We may update these Terms. The date of the latest version appears on this page.
  MARKDOWN

  OLD_CURRENT_TERMS = "#{TERMS_BODY}\n\n#{TERMS_CHANGES}".freeze

  RULES_BEFORE = <<~MARKDOWN.strip
    # No purchase necessary

    **NO PURCHASE NECESSARY TO ENTER OR WIN.** A purchase does not improve your chances of winning.

    # Who can enter

    Guam residents 21 or older at the time of entry. Employees of Ambros Inc., its suppliers, advertising agencies and retail licensees, and the people in their households, can’t enter.

    # Sponsor

    Ambros Inc. Each prize drawing in the Rewards shop shows its own prize, entry cost in points and drawing date.

    # How to enter

    Spend points on an entry in the Rewards shop, or enter free by mail.

    # Free entry by mail

    Hand-print your name, mailing address, phone number and the name of the prize drawing on a 3 × 5 inch card. Mail it in a sealed envelope to
  MARKDOWN

  RULES_AFTER = <<~MARKDOWN.strip
    , postmarked by the day before the drawing. One entry per envelope. A mail-in entry has the same chance of winning as any other entry.

    # Odds and prizes

    The odds depend on how many eligible entries come in. Prizes can’t be transferred or exchanged for cash. Winners are told in the app and must show a valid 21+ photo ID to collect.

    # 21+ · Enjoy responsibly

    Please don’t share prize drawings with anyone under 21.
  MARKDOWN

  OLD_RULES_ADDRESS = "[Mailing address to be confirmed by Ambros before launch]".freeze
  OLD_CURRENT_RULES = "#{RULES_BEFORE} #{OLD_RULES_ADDRESS}#{RULES_AFTER}".freeze

  STAMPS = {
    "privacy_markdown" => "privacy_updated_at",
    "current_terms_markdown" => "current_terms_updated_at",
    "current_official_rules_markdown" => "current_official_rules_updated_at"
  }.freeze

  def up
    row = select_one("SELECT * FROM site_settings ORDER BY id LIMIT 1")
    return if row.nil?

    replacements = {
      "privacy_markdown" => [ OLD_AMBROS_PRIVACY, NEW_AMBROS_PRIVACY ],
      "current_terms_markdown" => [ OLD_CURRENT_TERMS, new_current_terms(row) ],
      "current_official_rules_markdown" => [ OLD_CURRENT_RULES, "#{RULES_BEFORE} #{mailing_address}#{RULES_AFTER}" ]
    }.select { |field, (old_text, _)| row[field] == old_text }
    return if replacements.empty?

    now = Time.now.utc
    transaction do
      replacements.each do |field, (_, new_text)|
        execute <<~SQL
          UPDATE site_settings
          SET #{field} = #{quote(new_text)}, #{STAMPS.fetch(field)} = #{quote(now)}
          WHERE id = #{row['id'].to_i} AND #{field} = #{quote(row[field])}
        SQL
      end
      record_audit(ACTION, row["id"], {
        updated_fields: replacements.keys,
        previous: replacements.keys.to_h { |field| [ field, { text: row[field], updated_at: row[STAMPS.fetch(field)]&.to_s } ] },
        written: replacements.to_h { |field, (_, new_text)| [ field, new_text ] }
      })
    end
  end

  def down
    entry = select_one(<<~SQL.squish)
      SELECT target_id, metadata_json FROM audit_logs
      WHERE action = #{quote(ACTION)} AND target_type = 'SiteSetting' ORDER BY id DESC LIMIT 1
    SQL
    return if entry.nil?

    metadata = entry["metadata_json"].is_a?(String) ? JSON.parse(entry["metadata_json"]) : entry["metadata_json"]
    restored = []
    transaction do
      metadata.fetch("written").each do |field, written|
        next unless STAMPS.key?(field)

        previous = metadata.dig("previous", field)
        updated = exec_update(<<~SQL)
          UPDATE site_settings
          SET #{field} = #{quote(previous['text'])}, #{STAMPS.fetch(field)} = #{quote(previous['updated_at'])}
          WHERE id = #{entry['target_id'].to_i} AND #{field} = #{quote(written)}
        SQL
        restored << field if updated.positive?
      end
      record_audit(RESTORE_ACTION, entry["target_id"], { updated_fields: restored }) if restored.any?
    end
  end

  private

  def quote(value) = connection.quote(value)

  def record_audit(action, target_id, metadata)
    execute <<~SQL
      INSERT INTO audit_logs (actor_role, action, target_type, target_id, metadata_json, created_at)
      VALUES ('system', #{quote(action)}, 'SiteSetting', #{quote(target_id.to_s)},
              #{quote(metadata.to_json)}::jsonb, #{quote(Time.now.utc)})
    SQL
  end

  # The same wording LegalPageDefaults.current_terms gives a new row today.
  def new_current_terms(row)
    email = row["current_support_email"].to_s.strip.presence || DEFAULT_SUPPORT_EMAIL
    phone = row["current_support_phone"].to_s.strip.presence
    contact = "Questions about your account, points or a pickup? Email Current Guam at [#{email}](mailto:#{email})" \
              "#{phone ? " or call #{phone}" : ''}."
    "#{TERMS_BODY}\n\n# Contact us\n\n#{contact}\n\n#{TERMS_CHANGES}"
  end

  # The same address HeadquartersMailingAddress.for_rules gives today.
  def mailing_address
    address = select_value("SELECT address FROM branches WHERE slug = 'guam-hq' LIMIT 1").to_s
    parts = address.split(/\r?\n/).map(&:strip).reject(&:empty?)
    return MAILING_FALLBACK if parts.empty? || parts.first.downcase.start_with?("sample address")

    "Ambros Inc., #{parts.join(', ')}"
  end
end
