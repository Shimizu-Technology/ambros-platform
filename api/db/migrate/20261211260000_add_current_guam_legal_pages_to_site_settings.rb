# Slice L1: Current Guam's legal pages stop being hard-coded, and every legal page knows when it
# last changed.
#
#   site_settings.current_terms_markdown            Current Guam Terms (was JSX in apps/current)
#   site_settings.current_privacy_markdown          Current Guam Privacy (was JSX in apps/current)
#   site_settings.current_official_rules_markdown   Current Guam prize drawing official rules
#   site_settings.applicant_notice_version          the applicant privacy notice's version; the
#                                                   server bumps it when the notice changes, and
#                                                   each job application records it
#   site_settings.<page>_updated_at                 "Last updated" for each legal text
#
# The Current Guam texts are today's wording with one change (decision 1): the Terms no longer say
# points last 365 days, because nothing expires them. The applicant notice starts at the version
# every application has recorded so far ("2026-12-v1"). The Ambros "Last updated" dates come from
# the newest audit entry that changed the field, else the row's last save.
#
# The Ambros privacy text still carried by a never-edited row said Current Guam keeps an age cookie
# (`cg_age`). It doesn't (spec v9 §4.0b), so that default is replaced; edited text is left alone.
#
# Live-table safety: nullable columns with no default (catalog only), filled in one transaction on
# a one-row table. Every step is idempotent, so a retried deploy is safe.
class AddCurrentGuamLegalPagesToSiteSettings < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  CURRENT_TERMS = <<~MARKDOWN.strip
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

    # Changes

    We may update these Terms. The date of the latest version appears on this page.
  MARKDOWN

  CURRENT_PRIVACY = <<~MARKDOWN.strip
    # What we collect

    Your mobile number, an optional email for receipts, the date and method of your age check, your points and your pickups. We never store your date of birth, birth year or age.

    # Browsing

    Browsing events, drops and the shop needs no account and asks for nothing. We don’t set an age cookie. When you sign in, this browser tab keeps a sign-in token until you close it or sign out.

    # Texts

    We text a one-time code to sign you in. Marketing texts are separate and only sent if you opt in; reply STOP to cancel at any time.

    # Under 21

    We don’t knowingly collect personal information from anyone under 21. If a date of birth entered at sign-up shows you are under 21, we don’t store it or anything else you submitted.

    # Your choices

    You can close your Rewards account at any time. Closing it removes your contact details and ends your points.

    # Security

    Contact details are encrypted at rest, and pickup staff only see what they need to confirm a pickup.
  MARKDOWN

  CURRENT_OFFICIAL_RULES = <<~MARKDOWN.strip
    # No purchase necessary

    **NO PURCHASE NECESSARY TO ENTER OR WIN.** A purchase does not improve your chances of winning.

    # Who can enter

    Guam residents 21 or older at the time of entry. Employees of Ambros Inc., its suppliers, advertising agencies and retail licensees, and the people in their households, can’t enter.

    # Sponsor

    Ambros Inc. Each prize drawing in the Rewards shop shows its own prize, entry cost in points and drawing date.

    # How to enter

    Spend points on an entry in the Rewards shop, or enter free by mail.

    # Free entry by mail

    Hand-print your name, mailing address, phone number and the name of the prize drawing on a 3 × 5 inch card. Mail it in a sealed envelope to [Mailing address to be confirmed by Ambros before launch], postmarked by the day before the drawing. One entry per envelope. A mail-in entry has the same chance of winning as any other entry.

    # Odds and prizes

    The odds depend on how many eligible entries come in. Prizes can’t be transferred or exchanged for cash. Winners are told in the app and must show a valid 21+ photo ID to collect.

    # 21+ · Enjoy responsibly

    Please don’t share prize drawings with anyone under 21.
  MARKDOWN

  # The Ambros privacy text a never-edited row still has (SiteSetting::DEFAULT_ATTRIBUTES before L1).
  OLD_AMBROS_PRIVACY = <<~MARKDOWN.strip
    # Privacy Policy

    Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

    ## Age Verification Cookies

    The Ambros Inc. site has no age verification and sets no age cookie. Current Guam stores its age verification status in a host-only cookie (`cg_age`) without retaining your date of birth.
  MARKDOWN

  NEW_AMBROS_PRIVACY = <<~MARKDOWN.strip
    # Privacy Policy

    Ambros Inc. collects only the information needed to respond to wholesale inquiries, review job applications, and operate authorized 21+ consumer programs.

    ## Age checks

    The Ambros Inc. site has no age check and sets no age cookie. Current Guam checks age once, when a member joins Rewards, and never keeps the date of birth.
  MARKDOWN

  TEXT_COLUMNS = {
    current_terms_markdown: CURRENT_TERMS,
    current_privacy_markdown: CURRENT_PRIVACY,
    current_official_rules_markdown: CURRENT_OFFICIAL_RULES
  }.freeze

  # Each legal text and the column holding when it last changed.
  STAMPS = {
    terms_markdown: :terms_updated_at,
    privacy_markdown: :privacy_updated_at,
    applicant_privacy_notice: :applicant_privacy_notice_updated_at,
    current_terms_markdown: :current_terms_updated_at,
    current_privacy_markdown: :current_privacy_updated_at,
    current_official_rules_markdown: :current_official_rules_updated_at
  }.freeze

  FIRST_APPLICANT_NOTICE_VERSION = "2026-12-v1".freeze

  def up
    TEXT_COLUMNS.each_key do |column|
      add_column :site_settings, column, :text unless column_exists?(:site_settings, column)
    end
    unless column_exists?(:site_settings, :applicant_notice_version)
      add_column :site_settings, :applicant_notice_version, :string
    end
    STAMPS.each_value do |column|
      add_column :site_settings, column, :datetime unless column_exists?(:site_settings, column)
    end

    transaction { backfill! }
  end

  def down
    STAMPS.each_value { |column| remove_column :site_settings, column if column_exists?(:site_settings, column) }
    remove_column :site_settings, :applicant_notice_version if column_exists?(:site_settings, :applicant_notice_version)
    TEXT_COLUMNS.each_key { |column| remove_column :site_settings, column if column_exists?(:site_settings, column) }
    # The corrected Ambros privacy default stays: it's the true one.
  end

  private

  # Plain heredocs, not squish: the quoted legal texts keep their line breaks.
  def backfill!
    now = quote(Time.now.utc.strftime("%Y-%m-%d %H:%M:%S.%6N"))
    TEXT_COLUMNS.each do |column, text|
      execute <<~SQL
        UPDATE site_settings
        SET #{column} = #{quote(text)}, #{STAMPS.fetch(column)} = #{now}
        WHERE #{column} IS NULL
      SQL
    end

    execute <<~SQL.squish
      UPDATE site_settings SET applicant_notice_version = #{quote(FIRST_APPLICANT_NOTICE_VERSION)}
      WHERE applicant_notice_version IS NULL
    SQL

    %i[terms_markdown privacy_markdown applicant_privacy_notice].each do |field|
      stamp = STAMPS.fetch(field)
      execute <<~SQL.squish
        UPDATE site_settings SET #{stamp} = COALESCE((
          SELECT MAX(audit_logs.created_at) FROM audit_logs
          WHERE audit_logs.action = 'site_settings.updated'
            AND audit_logs.target_type = 'SiteSetting'
            AND audit_logs.target_id = site_settings.id::text
            AND audit_logs.metadata_json -> 'updated_fields' ? #{quote(field.to_s)}
        ), site_settings.updated_at)
        WHERE #{stamp} IS NULL
      SQL
    end

    execute <<~SQL
      UPDATE site_settings
      SET privacy_markdown = #{quote(NEW_AMBROS_PRIVACY)}, privacy_updated_at = #{now}
      WHERE privacy_markdown = #{quote(OLD_AMBROS_PRIVACY)}
    SQL
  end
end
