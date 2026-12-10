require "erb"
require "uri"

# The staff invitation email, in Ambros branding, sent through Resend. Clerk still owns the
# invitation and the sign-up: ClerkInvitationClient creates it with notify: false and hands back
# the sign-up url, and this email carries that url to the invitee.
#
# Kept a plain transactional email so it lands in the inbox: one link (plus the same link written
# out), a text part next to the HTML, a clear sender name, no images, no tracking, no marketing copy.
#
# Preview: unlike the inquiry, careers and receipt emails, a staff invite is never rerouted to the
# sandbox inbox. On the test site Owners invite their own addresses to try the staff site, and the
# invite link only works for the address Clerk created it for, so the copy must reach that person.
# Instead the subject says "[Test site]" whenever we are not on live production.
class StaffInviteEmail
  SUBJECT = "You're invited to the Ambros staff site".freeze
  TEST_SITE_PREFIX = "[Test site] ".freeze
  DEFAULT_FROM_EMAIL = "Ambros Staff <noreply@shimizu-technology.com>".freeze
  TIMEZONE = "Pacific/Guam".freeze
  FOOTER_PLACE = "Ambros Inc. · Harmon, Guam".freeze
  OWNER_SUMMARY = "manage everything on the staff site, including staff, roles and assignments".freeze
  # The Person screen's area names, with the terse ones spelled out for someone new.
  AREA_PHRASES = StaffAccessSummary::AREA_PHRASES.merge(
    "careers" => "the Careers section",
    "inquiries" => "customer inquiries",
    "pickup" => "Rewards pickups"
  ).freeze

  # Brand colors (apps/ambros v4): warm paper, mat, ink, crest crimson darkened for white text (AA).
  PAPER = "#F4EFE6".freeze
  MAT = "#FBF8F2".freeze
  INK = "#1C1916".freeze
  INK_2 = "#4A433C".freeze
  CRIMSON = "#E32627".freeze
  CRIMSON_INK = "#B71D20".freeze
  KRAFT_INK = "#7A5F3A".freeze
  RULE = "#E2D9C9".freeze
  SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif".freeze
  LABEL = "Oswald, 'Arial Narrow', Arial, sans-serif".freeze

  # status: "delivered", "rejected_http_<code>", "network_error", "invalid_url" or
  # "skipped_unconfigured" (no RESEND_API_KEY).
  Result = Data.define(:delivered, :status, :to, :subject, :message_id)

  class << self
    # The key and the link are checked before anything is built, so an unusable link never
    # reaches the email body.
    def deliver(staff_user:, inviter:, url:, expires_at: nil, env: ENV)
      api_key = env["RESEND_API_KEY"].to_s.strip
      if api_key.empty?
        Rails.logger.info("[StaffInviteEmail] Skipping Resend dispatch (RESEND_API_KEY unset) staff_user_id=#{staff_user.id}")
        return unsent("skipped_unconfigured", staff_user)
      end
      unless valid_url?(url)
        Rails.logger.warn("[StaffInviteEmail] Clerk returned no usable invite link staff_user_id=#{staff_user.id}")
        return unsent("invalid_url", staff_user)
      end

      envelope = build_envelope(staff_user: staff_user, inviter: inviter, url: url, expires_at: expires_at, env: env)
      response = ResendEmailClient.post(envelope: envelope, api_key: api_key)
      unless response.delivered
        Rails.logger.warn("[StaffInviteEmail] Invite email not sent staff_user_id=#{staff_user.id} #{response.status}")
      end
      Result.new(delivered: response.delivered, status: response.status, to: envelope[:to], subject: envelope[:subject],
                 message_id: response.message_id)
    end

    def build_envelope(staff_user:, inviter:, url:, expires_at: nil, env: ENV)
      content = content_for(staff_user: staff_user, inviter: inviter, url: url, expires_at: expires_at)
      subject = InquiryNotificationService.preview_sandbox_mode?(env: env) ? "#{TEST_SITE_PREFIX}#{SUBJECT}" : SUBJECT
      {
        from: env["STAFF_INVITE_FROM_EMAIL"].to_s.strip.presence || DEFAULT_FROM_EMAIL,
        to: [ staff_user.email ],
        subject: subject,
        text: text_body(content),
        html: html_body(content, subject)
      }
    end

    # The link carries a sign-up ticket, so only a plain https URL to a real host will do: no
    # http (the ticket would cross the network in the clear), no userinfo ("https://x@host"
    # hides the real host), no whitespace or control characters, no other schemes.
    def valid_url?(url)
      value = url.to_s
      return false if value.empty? || value.match?(/[\s[:cntrl:]]/)

      uri = URI.parse(value)
      uri.is_a?(URI::HTTPS) && uri.host.present? && uri.userinfo.nil?
    rescue URI::InvalidURIError
      false
    end

    # "Kim Santos invited you…", or a neutral subject when the inviter has no name on file.
    def inviter_name(inviter)
      inviter&.full_name.to_s.strip.presence || "An Ambros Owner"
    end

    # What the invitee will be able to do, as the end of "You'll be able to …", by area rather
    # than by permission so it stays one short clause: "manage the Ambros site and the media
    # library, and view Current Guam". Scope limits keep the Person screen's wording ("Guam only").
    def role_summary(staff_user)
      summary = StaffAccessSummary.for_staff_user(staff_user)
      return OWNER_SUMMARY if summary[:owner]

      clauses = area_clauses("manage", summary[:can_edit])
      managed = summary[:can_edit].map { |entry| [ area_of(entry[:key]), entry[:scope] ] }
      clauses += area_clauses("view", summary[:can_view].reject { |entry| managed.include?([ area_of(entry[:key]), entry[:scope] ]) })
      return nil if clauses.empty?

      to_list(clauses, ", and")
    end

    # "This link works for 30 days, until January 9, 2027." Clerk's own expiry wins; the
    # configured length is the fallback.
    def expiry_sentence(expires_at, now: Time.current)
      if expires_at.nil?
        return "This link works for #{ClerkInvitationClient::EXPIRES_IN_DAYS} days."
      end

      until_date = expires_at.in_time_zone(TIMEZONE).strftime("%B %-d, %Y")
      days = ((expires_at - now) / 1.day).round
      days > 1 ? "This link works for #{days} days, until #{until_date}." : "This link works until #{until_date}."
    end

    private

    def unsent(status, staff_user)
      Result.new(delivered: false, status: status, to: [ staff_user.email ], subject: SUBJECT, message_id: nil)
    end

    def area_of(permission_key)
      StaffPermissionCatalog.fetch(permission_key).area
    end

    # One clause per scope: "manage the Ambros site and the media library (Guam only)".
    def area_clauses(verb, entries)
      entries.group_by { |entry| entry[:scope] }.map do |scope, grouped|
        areas = grouped.map { |entry| area_of(entry[:key]) }.uniq.sort_by { |area| AREA_PHRASES.keys.index(area) || AREA_PHRASES.size }
        "#{verb} #{to_list(areas.map { |area| AREA_PHRASES.fetch(area, area) }, ' and')}#{scope ? " (#{scope})" : ''}"
      end
    end

    def to_list(items, joiner)
      return items.first.to_s if items.size <= 1

      "#{items[0..-2].join(', ')}#{joiner} #{items.last}"
    end

    def content_for(staff_user:, inviter:, url:, expires_at:)
      first_name = staff_user.full_name.to_s.strip.split(/\s+/).first
      summary = role_summary(staff_user)
      inviter = inviter_name(inviter)
      {
        greeting: first_name.present? ? "Hi #{first_name}," : "Hello,",
        intro: "#{inviter} invited you to the Ambros staff site.",
        abilities: summary ? "You'll be able to #{summary}." : "An Owner will choose what you can see after you sign in.",
        action: "Click the button to set up your sign-in.",
        expiry: expiry_sentence(expires_at),
        fallback: "If the button doesn't work, copy this link into your browser:",
        unexpected: "Weren't expecting this? You can ignore this email, or ask #{inviter} about it.",
        url: url.to_s
      }
    end

    def text_body(c)
      [
        c[:greeting],
        "",
        "#{c[:intro]} #{c[:abilities]}",
        "",
        "#{c[:action]} Accept the invitation here:",
        c[:url],
        "",
        c[:expiry],
        "",
        "--",
        c[:unexpected],
        FOOTER_PLACE
      ].join("\n")
    end

    def h(value)
      ERB::Util.html_escape(value.to_s)
    end

    def html_body(c, subject)
      <<~HTML
        <!doctype html>
        <html lang="en">
        <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="color-scheme" content="light dark">
        <meta name="supported-color-schemes" content="light dark">
        <title>#{h(subject)}</title>
        <style>
          @media (prefers-color-scheme: dark) {
            .bg { background-color: #141210 !important; }
            .card { background-color: #1F1B18 !important; border-color: #3A332D !important; }
            .ink { color: #F4EFE6 !important; }
            .muted { color: #CDBFAA !important; }
            .link { color: #FF8A84 !important; }
            .rule { border-color: #3A332D !important; }
          }
          [data-ogsc] .ink { color: #F4EFE6 !important; }
          [data-ogsc] .muted { color: #CDBFAA !important; }
          [data-ogsc] .link { color: #FF8A84 !important; }
          @media (max-width: 600px) { .pad { padding-left: 24px !important; padding-right: 24px !important; } }
        </style>
        </head>
        <body class="bg" style="margin:0; padding:0; background-color:#{PAPER};">
        <div style="display:none; max-height:0; overflow:hidden; mso-hide:all;">#{h(c[:intro])}</div>
        <table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#{PAPER};">
          <tr>
            <td align="center" style="padding:32px 16px;">
              <table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px; background-color:#{MAT}; border:1px solid #{RULE}; border-radius:10px;">
                <tr>
                  <td class="pad" style="padding:32px 40px 8px 40px;">
                    <div class="ink" style="font-family:#{LABEL}; font-size:24px; line-height:28px; font-weight:700; letter-spacing:5px; color:#{INK};">AMBROS</div>
                    <div style="width:36px; height:3px; line-height:3px; font-size:0; background-color:#{CRIMSON}; margin:8px 0 6px 0;">&nbsp;</div>
                    <div class="muted" style="font-family:#{LABEL}; font-size:12px; line-height:16px; letter-spacing:2px; text-transform:uppercase; color:#{KRAFT_INK};">Staff site</div>
                  </td>
                </tr>
                <tr>
                  <td class="pad ink" style="padding:24px 40px 0 40px; font-family:#{SANS}; font-size:16px; line-height:24px; color:#{INK};">
                    <p style="margin:0 0 16px 0;">#{h(c[:greeting])}</p>
                    <p style="margin:0 0 16px 0;">#{h(c[:intro])} #{h(c[:abilities])}</p>
                    <p style="margin:0 0 24px 0;">#{h(c[:action])}</p>
                  </td>
                </tr>
                <tr>
                  <td class="pad" style="padding:0 40px;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td align="center" bgcolor="#{CRIMSON_INK}" style="padding:14px 28px; border-radius:6px; background-color:#{CRIMSON_INK};">
                          <a href="#{h(c[:url])}" target="_blank" rel="noopener noreferrer" style="display:inline-block; font-family:#{SANS}; font-size:17px; line-height:22px; font-weight:700; color:#FFFFFF; text-decoration:none;">Accept invitation</a>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td class="pad ink" style="padding:20px 40px 0 40px; font-family:#{SANS}; font-size:15px; line-height:22px; color:#{INK};">
                    <p style="margin:0 0 16px 0;">#{h(c[:expiry])}</p>
                    <p class="muted" style="margin:0 0 4px 0; font-size:14px; line-height:20px; color:#{INK_2};">#{h(c[:fallback])}</p>
                    <p style="margin:0 0 28px 0; font-size:14px; line-height:20px; word-break:break-all;"><a class="link" href="#{h(c[:url])}" target="_blank" rel="noopener noreferrer" style="color:#{CRIMSON_INK}; text-decoration:underline;">#{h(c[:url])}</a></p>
                  </td>
                </tr>
                <tr>
                  <td class="pad" style="padding:0 40px 28px 40px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                      <tr>
                        <td class="rule muted" style="border-top:1px solid #{RULE}; padding-top:16px; font-family:#{SANS}; font-size:13px; line-height:19px; color:#{INK_2};">
                          #{h(c[:unexpected])}<br>
                          #{h(FOOTER_PLACE)}
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
        </body>
        </html>
      HTML
    end
  end
end
