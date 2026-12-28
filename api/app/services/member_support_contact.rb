# Use the published Ambros main line until staff set a contact on Legal pages.
# The email and phone go into Markdown links and mailto:/tel: hrefs, so both are allowlisted:
# no `?`, `&`, brackets, parentheses, angle brackets, quotes or control characters can get in.
module MemberSupportContact
  DEFAULT = { email: nil, phone: "+1 (671) 477-1826", label: "Ambros HQ" }.freeze
  # Kept only to match historical Terms in the review tasks.
  DEFAULT_EMAIL = "info@ambrosguam.com".freeze
  COLUMNS = %i[current_support_email current_support_phone current_support_label].freeze
  EMAIL_FORMAT = /\A[a-z0-9._%+\-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+\z/i
  # At least one digit; digits, spaces and + ( ) - . only.
  PHONE_FORMAT = /\A(?=.*\d)[0-9+().\- ]+\z/
  CONTROL_CHARACTERS = /[[:cntrl:]]/

  module_function

  def current(setting = nil)
    values = setting ? COLUMNS.map { |column| setting.public_send(column) } : saved_values
    from_values(*values)
  rescue ActiveRecord::ActiveRecordError
    DEFAULT
  end

  def from_values(email = nil, phone = nil, label = nil)
    # Plain spaces only: String#strip would also drop NUL and newlines the allowlist must see.
    email, phone, label = [ email, phone, label ].map { |value| value.to_s.gsub(/\A +| +\z/, "") }
    email = nil unless email.match?(EMAIL_FORMAT)
    phone = nil unless phone.match?(PHONE_FORMAT)
    label = nil if label.empty? || label.match?(CONTROL_CHARACTERS)
    return DEFAULT.merge(label: label || DEFAULT[:label]) unless email || phone

    { email: email, phone: phone, label: label }
  end

  # "info@example.com", or "info@example.com or <phone>" when a phone is set.
  def reach(contact = current)
    [ contact[:email], contact[:phone] ].compact.join(" or ")
  end

  # Match the Terms when the only contact is the published main line.
  def phrase(contact = current)
    return "Call Ambros HQ at #{contact[:phone]}" if !contact[:email] && contact[:phone] == DEFAULT[:phone]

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
