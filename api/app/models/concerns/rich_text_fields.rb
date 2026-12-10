# Fields that hold formatted text (stored as markdown, edited with the admin's formatting
# toolbar and rendered by packages/rich-text). The toolbar never produces HTML, so an HTML tag or
# comment in one of these fields means code was pasted around the editor: refuse it (422) with a
# plain sentence. Markdown autolinks such as <https://ambros.com> are not tags.
#
# Only a changed value is checked, so text saved before this rule never blocks an unrelated edit.
# The public renderer never renders raw HTML either way.
module RichTextFields
  extend ActiveSupport::Concern

  # A tag name followed by whitespace, "/" (HTML5 allows <svg/onload=...>) or ">", or any "<!"
  # (comments, doctype) or "<?" (processing instructions).
  RAW_HTML = %r{</?[a-z][a-z0-9-]*(?:[\s/][^<>]*)?>|<!|<\?}i
  MESSAGE = "has formatting pasted as code (text between < and >). " \
            "Use the formatting buttons instead.".freeze

  def self.raw_html?(value)
    value.is_a?(String) && RAW_HTML.match?(value)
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
