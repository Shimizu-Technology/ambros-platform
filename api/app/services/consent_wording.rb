# Slice N2: the exact marketing consent words a member agrees to (legal-compliance §6.4, LC-10).
#
# config/consent_wording.json is the one copy; apps/current/src/lib/consentWording.json must match
# it (spec/services/consent_wording_spec.rb checks). The app sends the version it showed, and the
# server records its own text for that version, so a stale page is refused (consent_text_outdated)
# rather than recorded with words the member never saw. Changing any words means a new version.
#
# Keys: sms_signup (the Join checkbox), sms_app (Preferences, with the masked number filled in) and
# email (both places).
module ConsentWording
  PATH = Rails.root.join("config/consent_wording.json")
  ENTRIES = JSON.parse(File.read(PATH)).transform_values(&:freeze).freeze

  module_function

  # The full text for `key` at `version`, or raises consent_text_outdated when the version isn't the
  # current one for that key. `phone_masked` fills the sms_app wording's {phone}.
  def text!(key, version, phone_masked: nil)
    entry = ENTRIES.fetch(key.to_s)
    raise ConsumerAuthError.new(:consent_text_outdated) unless version.is_a?(String) && version == entry["version"]

    text(entry, phone_masked: phone_masked)
  end

  def version(key)
    ENTRIES.fetch(key.to_s).fetch("version")
  end

  def text(entry, phone_masked: nil)
    body = entry["body"]
    body = body.gsub("{phone}", phone_masked.to_s) if body.include?("{phone}")
    [ entry["lead"], body, entry["tail"] ].join(" ")
  end
end
