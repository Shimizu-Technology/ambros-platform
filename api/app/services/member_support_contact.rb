# How a Current Guam member reaches a person: the support contact staff set on the Legal pages
# screen (site_settings.current_support_email, _phone and _label). With no email saved it's the
# island's public inbox. Every "Contact Current Guam" message, the footer and the public payloads
# (`member_support`) read it from here.
#
# The email and phone go into Markdown links and mailto:/tel: hrefs, so both are allowlisted:
# no `?`, `&`, brackets, parentheses, angle brackets, quotes or control characters can get in.
module MemberSupportContact
  DEFAULT_EMAIL = "info@ambrosguam.com".freeze
  COLUMNS = %i[current_support_email current_support_phone current_support_label].freeze
  EMAIL_FORMAT = /\A[a-z0-9._%+\-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+\z/i
  # At least one digit; digits, spaces and + ( ) - . only.
  PHONE_FORMAT = /\A(?=.*\d)[0-9+().\- ]+\z/
  CONTROL_CHARACTERS = /[[:cntrl:]]/

  module_function

  # { email:, phone:, label: }: email always present; phone and label nil when not set. A saved
  # value that fails the allowlist (an older row) is treated as not set.
  def current(setting = nil)
    email, phone, label = setting ? COLUMNS.map { |column| setting.public_send(column) } : saved_values
    # Plain spaces only: String#strip would also drop NUL and newlines the allowlist must see.
    email, phone, label = [ email, phone, label ].map { |value| value.to_s.gsub(/\A +| +\z/, "") }
    {
      email: email.match?(EMAIL_FORMAT) ? email : DEFAULT_EMAIL,
      phone: phone.match?(PHONE_FORMAT) ? phone : nil,
      label: label.empty? || label.match?(CONTROL_CHARACTERS) ? nil : label
    }
  rescue ActiveRecord::ActiveRecordError
    { email: DEFAULT_EMAIL, phone: nil, label: nil }
  end

  # "info@example.com", or "info@example.com or <phone>" when a phone is set.
  def reach(contact = current)
    [ contact[:email], contact[:phone] ].compact.join(" or ")
  end

  # "Contact Current Guam at <reach>". No full stop.
  def phrase(contact = current)
    "Contact Current Guam at #{reach(contact)}"
  end

  # The tel: href for a phone ("+16710000100"), or nil when it has no digits.
  def tel_href(phone)
    digits = phone.to_s.gsub(/[^0-9+]/, "")
    digits.match?(/\d/) ? "tel:#{digits}" : nil
  end

  # Replaces the `%{contact}` token in a member-facing message with #phrase.
  def fill(message, contact = nil)
    return message unless message.to_s.include?("%{contact}")

    message.gsub("%{contact}") { phrase(contact || current) }
  end

  def saved_values
    SiteSetting.pick(*COLUMNS) || []
  end
end
