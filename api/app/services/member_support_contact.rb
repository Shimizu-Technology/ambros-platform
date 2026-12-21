# How a Current Guam member reaches a person: the support contact staff set on the Legal pages
# screen (site_settings.current_support_email, _phone and _label). With no email saved it's the
# island's public inbox. Every "Contact Current Guam" message, the footer and the public payloads
# (`member_support`) read it from here.
module MemberSupportContact
  DEFAULT_EMAIL = "info@ambrosguam.com".freeze
  COLUMNS = %i[current_support_email current_support_phone current_support_label].freeze

  module_function

  # { email:, phone:, label: }: email always present; phone and label nil when not set.
  def current(setting = nil)
    email, phone, label = setting ? COLUMNS.map { |column| setting.public_send(column) } : saved_values
    { email: email.to_s.strip.presence || DEFAULT_EMAIL, phone: phone.to_s.strip.presence, label: label.to_s.strip.presence }
  rescue ActiveRecord::ActiveRecordError
    { email: DEFAULT_EMAIL, phone: nil, label: nil }
  end

  # "Contact Current Guam at info@example.com" (" or <phone>" when a phone is set). No full stop.
  def phrase(contact = current)
    reach = [ contact[:email], contact[:phone] ].compact.join(" or ")
    "Contact Current Guam at #{reach}"
  end

  # Replaces the `%{contact}` token in a member-facing message with #phrase.
  def fill(message, contact = nil)
    return message unless message.to_s.include?("%{contact}")

    message.gsub("%{contact}", phrase(contact || current))
  end

  def saved_values
    SiteSetting.pick(*COLUMNS) || []
  end
end
