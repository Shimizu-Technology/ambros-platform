require "erb"

# Slice N4: the Current Guam campaign email, as HTML and plain text.
#
# The body is the campaign's rich text (markdown, written with the admin's formatting buttons and
# the same "body" set packages/rich-text renders: bold, italic, lists and links). It's rendered here
# from escaped text, so nothing a staff member types can become markup: only those few tags are
# made, and a link is kept only when it's https, mailto, tel or a path on the Current Guam app.
#
# Every email carries what CAN-SPAM and legal-compliance §4.4/§4.8 ask for: why they got it, the
# unsubscribe link (plus the List-Unsubscribe headers the sender adds), the company's address, and
# the 21+ line with "don't forward to anyone under 21".
module EmailCampaignTemplate
  TEAL = "#27CCC0".freeze
  INK = "#161616".freeze
  MUTED = "#5B6166".freeze
  SUNLIT = "#F7F8F8".freeze
  WHY_LINE = "You get this because you said yes to emails from Current Guam Rewards.".freeze
  UNSUBSCRIBE_WORDS = "Unsubscribe".freeze

  module_function

  # { subject:, html:, text: }. address: MemberEmail.company_address (the caller refuses to send
  # without one).
  def render(campaign, unsubscribe_url:, address:, app_url: nil)
    subject = campaign.subject.to_s
    preheader = campaign.preheader.to_s
    blocks = parse(campaign.body_markdown.to_s)
    { subject: subject, html: html(subject, preheader, blocks, unsubscribe_url, address, app_url),
      text: text(preheader, blocks, unsubscribe_url, address, app_url) }
  end

  # ---- markdown (the "body" preset) -------------------------------------------------------------

  # [[:p, [lines]], [:ul, [items]], [:ol, [items]]]. Headings read as paragraphs, as in the body preset.
  def parse(markdown)
    blocks = []
    markdown.gsub("\r\n", "\n").split(/\n[ \t]*\n+/).each do |chunk|
      lines = chunk.split("\n").map(&:rstrip).reject(&:empty?)
      next if lines.empty?

      if lines.all? { |line| line.match?(/\A\s*[-*+]\s+/) }
        blocks << [ :ul, lines.map { |line| line.sub(/\A\s*[-*+]\s+/, "") } ]
      elsif lines.all? { |line| line.match?(/\A\s*\d{1,3}[.)]\s+/) }
        blocks << [ :ol, lines.map { |line| line.sub(/\A\s*\d{1,3}[.)]\s+/, "") } ]
      else
        blocks << [ :p, lines.map { |line| line.sub(/\A\s{0,3}\#{1,6}\s+/, "") } ]
      end
    end
    blocks
  end

  LINK = /\[([^\]\n]+)\]\(([^)\s]+)\)/
  AUTOLINK = /<((?:https|mailto|tel):[^>\s]+)>/

  # A link the email may carry, or nil (its words stay, unlinked).
  def safe_href(href, app_url)
    href = href.to_s.strip
    return href if href.match?(%r{\Ahttps://[^\s/]+}) || href.match?(/\A(mailto|tel):[^\s]+\z/)
    return "#{app_url.chomp('/')}#{href}" if app_url.present? && href.match?(%r{\A/(?!/)\S*\z})

    nil
  end

  def inline_html(text, app_url)
    out = +""
    rest = text
    until rest.empty?
      link = rest.match(LINK)
      auto = rest.match(AUTOLINK)
      match = [ link, auto ].compact.min_by { |m| m.begin(0) }
      if match.nil?
        out << emphasis(ERB::Util.html_escape(rest))
        break
      end
      out << emphasis(ERB::Util.html_escape(match.pre_match))
      words, href = match.equal?(link) ? [ link[1], link[2] ] : [ auto[1], auto[1] ]
      safe = safe_href(href, app_url)
      escaped = emphasis(ERB::Util.html_escape(words))
      out << (safe ? %(<a href="#{ERB::Util.html_escape(safe)}" style="color:#{INK};text-decoration:underline">#{escaped}</a>) : escaped)
      rest = match.post_match
    end
    out
  end

  def emphasis(escaped)
    escaped.gsub(/\*\*(?=\S)(.+?)(?<=\S)\*\*/, '<strong>\1</strong>')
           .gsub(/__(?=\S)(.+?)(?<=\S)__/, '<strong>\1</strong>')
           .gsub(/(?<![*\w])\*(?=\S)(.+?)(?<=\S)\*(?![*\w])/, '<em>\1</em>')
           .gsub(/(?<![_\w])_(?=\S)(.+?)(?<=\S)_(?![_\w])/, '<em>\1</em>')
  end

  def inline_text(text, app_url)
    text.gsub(LINK) { safe_href(Regexp.last_match(2), app_url) ? "#{Regexp.last_match(1)} (#{safe_href(Regexp.last_match(2), app_url)})" : Regexp.last_match(1) }
        .gsub(AUTOLINK) { Regexp.last_match(1) }
        .gsub(/\*\*(.+?)\*\*|__(.+?)__/) { Regexp.last_match(1) || Regexp.last_match(2) }
        .gsub(/(?<![*\w])\*(?=\S)(.+?)(?<=\S)\*(?![*\w])/, '\1')
  end

  # ---- HTML ------------------------------------------------------------------------------------

  def body_html(blocks, app_url)
    p_style = "margin:0 0 16px;font-size:16px;line-height:1.55;color:#{INK}"
    blocks.map do |kind, lines|
      case kind
      when :p then %(<p style="#{p_style}">#{lines.map { |line| inline_html(line, app_url) }.join('<br>')}</p>)
      else
        tag = kind.to_s
        items = lines.map { |line| %(<li style="margin:0 0 6px">#{inline_html(line, app_url)}</li>) }.join
        %(<#{tag} style="#{p_style};padding-left:22px">#{items}</#{tag}>)
      end
    end.join("\n")
  end

  def html(subject, preheader, blocks, unsubscribe_url, address, app_url)
    e = ->(value) { ERB::Util.html_escape(value.to_s) }
    small = "margin:0 0 8px;font-size:13px;line-height:1.5;color:#{MUTED}"
    <<~HTML
      <!doctype html>
      <html lang="en">
      <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>#{e.call(subject)}</title></head>
      <body style="margin:0;padding:0;background:#{SUNLIT};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
      <div style="display:none;max-height:0;overflow:hidden;opacity:0">#{e.call(preheader)}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#{SUNLIT}"><tr><td align="center" style="padding:24px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#FFFFFF;border-radius:12px">
      <tr><td style="padding:20px 24px;border-bottom:4px solid #{TEAL}">
      <p style="margin:0;font-size:20px;font-weight:800;letter-spacing:0.02em;color:#{INK}">Current Guam</p>
      <p style="margin:2px 0 0;font-size:13px;color:#{MUTED}">Rewards · 21+</p>
      </td></tr>
      <tr><td style="padding:24px">
      #{body_html(blocks, app_url)}
      </td></tr>
      <tr><td style="padding:16px 24px 24px;border-top:1px solid #E3E6E8">
      <p style="#{small};font-weight:700;color:#{INK}">#{e.call(RewardReceiptService::RESPONSIBILITY_LINE)}</p>
      <p style="#{small}">#{e.call(WHY_LINE)} <a href="#{e.call(unsubscribe_url)}" style="color:#{INK};text-decoration:underline">#{UNSUBSCRIBE_WORDS}</a></p>
      <p style="#{small}">#{e.call(address)}</p>
      </td></tr>
      </table>
      </td></tr></table>
      </body>
      </html>
    HTML
  end

  def text(preheader, blocks, unsubscribe_url, address, app_url)
    body = blocks.map do |kind, lines|
      case kind
      when :p then lines.map { |line| inline_text(line, app_url) }.join("\n")
      when :ul then lines.map { |line| "- #{inline_text(line, app_url)}" }.join("\n")
      else lines.each_with_index.map { |line, i| "#{i + 1}. #{inline_text(line, app_url)}" }.join("\n")
      end
    end
    [ *([ preheader, "" ] if preheader.present?), body.join("\n\n"), "", "--",
      RewardReceiptService::RESPONSIBILITY_LINE, WHY_LINE, "#{UNSUBSCRIBE_WORDS}: #{unsubscribe_url}", address ].join("\n")
  end
end
