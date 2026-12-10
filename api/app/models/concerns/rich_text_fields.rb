# Fields that hold formatted text (stored as markdown, edited with the admin's formatting
# toolbar and rendered by packages/rich-text). The toolbar never produces HTML, so an HTML tag or
# comment in one of these fields means code was pasted around the editor: refuse it (422) with a
# plain sentence. Markdown autolinks such as <https://ambros.com> are not tags.
#
# Only a changed value is checked, so text saved before this rule never blocks an unrelated edit.
# The public renderer never renders raw HTML either way.
module RichTextFields
  extend ActiveSupport::Concern

  # Same rule as packages/rich-text/src/rawHtml.ts; both run the shared cases in
  # packages/rich-text/src/raw-html-cases.json.
  # - Any "<!" or "<?" is refused (comments, doctypes, processing instructions).
  # - A tag is "<" or "</", a letter-led name, then ">" or ASCII whitespace or "/" followed by
  #   anything up to a ">". Attribute values may contain "<" (<img alt="<" onerror=...>).
  # - Only the text up to the last ">" is searched, so the scan stays linear.
  # - Whitespace is spelled out so Ruby and JavaScript agree.
  DECLARATION = /<[!?]/
  # Letters are spelled out instead of /i: Ruby's /i also folds "ſ" (U+017F) and
  # Kelvin sign "K" (U+212A) into ASCII letters, JavaScript's doesn't.
  TAG = %r{</?[A-Za-z][A-Za-z0-9-]*(?:[ \t\r\n\f/][^>]*)?>}
  MESSAGE = "has formatting pasted as code (text between < and >). " \
            "Use the formatting buttons instead.".freeze

  def self.raw_html?(value)
    return false unless value.is_a?(String)
    return true if DECLARATION.match?(value)

    last = value.rindex(">")
    !last.nil? && TAG.match?(value[0..last])
  end

  class_methods do
    def rich_text_fields(*attributes)
      attributes.each do |attribute|
        validate do
          next unless will_save_change_to_attribute?(attribute)
          next unless RichTextFields.raw_html?(public_send(attribute))

          errors.add(attribute, :raw_html, message: MESSAGE)
        end
      end
    end
  end
end
