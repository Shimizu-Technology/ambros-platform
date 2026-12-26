require_relative "20261211260000_add_current_guam_legal_pages_to_site_settings"

# Only replace the original and persistent-sign-in defaults. Keep the original bytes and
# page timestamp for rollback, as in RefreshStaleLegalDefaults.
class RefreshCurrentPrivacyDefault < ActiveRecord::Migration[8.1]
  ACTION = "site_settings.current_privacy_refreshed".freeze
  PREVIOUS = <<~MARKDOWN.strip.freeze
    # What we collect

    The mobile number or email address you sign in with, an optional email for receipts and messages, the date and method of your age check, your points and your pickups. We never store your date of birth, birth year or age.

    # Browsing

    Browsing events, drops and the shop needs no account and asks for nothing. We don’t set an age cookie. When you sign in, we set one cookie that keeps you signed in on this device, so you don’t need a new code every visit. It holds a random sign-in key, not your details, can’t be read by the page, and isn’t used for tracking or ads. It ends when you sign out, close your account, or don’t visit for 30 days. The app also remembers on this device that you’re signed in, so it knows to check.

    # Sign-in codes, texts and emails

    We text or email a one-time code to sign you in, to the number or address you choose. A sign-in code is never marketing, and confirming your email doesn’t sign you up for emails. Marketing texts and emails are separate and only sent if you opt in; reply STOP to cancel texts, or use the unsubscribe link in any marketing email.

    # Under 21

    We don’t knowingly collect personal information from anyone under 21. If a date of birth entered at sign-up shows you are under 21, we don’t store it or anything else you submitted.

    # Your choices

    You can close your Rewards account at any time. Closing it removes your contact details and ends your points.

    # Security

    Contact details are encrypted at rest, and pickup staff only see what they need to confirm a pickup.
  MARKDOWN

  UPDATED = <<~MARKDOWN.strip.freeze
    # What we collect

    The mobile number or email address you sign in with, an optional email for receipts and messages, the date and method of your age check, your points and your pickups. We never store your date of birth, birth year or age.

    # Browsing

    Browsing events, drops and the shop needs no account and asks for nothing. We don’t set an age cookie. When you sign in, we set one cookie that keeps you signed in on this device, so you don’t need a new code every visit. It holds a random sign-in key, not your details, can’t be read by the page, and isn’t used for tracking or ads. It ends when you sign out, close your account, or don’t visit for 30 days. Even if you visit every day, you’ll need to sign in again after 90 days. The app also remembers on this device that you’re signed in, so it knows to check.

    Join and Sign in load Cloudflare Turnstile to check that you’re human and stop bots. Cloudflare receives your IP address, information about your browser and its connection, and the site you’re visiting.

    # Sign-in codes, texts and emails

    We text or email a one-time code to sign you in, to the number or address you choose. A sign-in code is never marketing, and confirming your email doesn’t sign you up for emails. Marketing texts and emails are separate and only sent if you opt in; reply STOP to cancel texts, or use the unsubscribe link in any marketing email.

    # Under 21

    We don’t knowingly collect personal information from anyone under 21. If a date of birth entered at sign-up shows you are under 21, we don’t store it or anything else you submitted.

    # Your choices

    You can close your Rewards account at any time. Closing it removes your contact details and ends your points.

    # Security

    Contact details are encrypted at rest, and pickup staff only see what they need to confirm a pickup.
  MARKDOWN

  def up
    row = select_one("SELECT * FROM site_settings ORDER BY id LIMIT 1 FOR UPDATE")
    return unless row

    text = row.fetch("current_privacy_markdown")
    defaults = [ AddCurrentGuamLegalPagesToSiteSettings::CURRENT_PRIVACY, PREVIOUS ]
    return unless defaults.include?(text.to_s.gsub(/\r\n?/, "\n").strip)

    now = quote(Time.now.utc)
    execute <<~SQL
      UPDATE site_settings SET current_privacy_markdown = #{quote(UPDATED)},
        current_privacy_updated_at = #{now}, updated_at = #{now} WHERE id = #{row.fetch("id").to_i}
    SQL
    audit(row.fetch("id"), ACTION, text: text, stamp: row["current_privacy_updated_at"]&.to_s)
  end

  def down
    entry = select_one(<<~SQL)
      SELECT target_id, metadata_json FROM audit_logs WHERE action = #{quote(ACTION)}
        AND target_type = 'SiteSetting' ORDER BY id DESC LIMIT 1
    SQL
    return unless entry

    previous = entry.fetch("metadata_json")
    previous = JSON.parse(previous) if previous.is_a?(String)
    id = entry.fetch("target_id").to_i
    restored = exec_update(<<~SQL)
      UPDATE site_settings SET current_privacy_markdown = #{quote(previous.fetch("text"))},
        current_privacy_updated_at = #{quote(previous.fetch("stamp"))}, updated_at = #{quote(Time.now.utc)}
      WHERE id = #{id} AND current_privacy_markdown = #{quote(UPDATED)}
    SQL
    audit(id, "site_settings.current_privacy_restored", {}) if restored.positive?
  end

  private

  def quote(value) = connection.quote(value)

  def audit(id, action, metadata)
    execute <<~SQL
      INSERT INTO audit_logs (actor_role, action, target_type, target_id, metadata_json, created_at)
      VALUES ('system', #{quote(action)}, 'SiteSetting', #{quote(id.to_s)},
              #{quote(metadata.to_json)}::jsonb, #{quote(Time.now.utc)})
    SQL
  end
end
