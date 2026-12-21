require "digest"

# Slice N2: one row per marketing consent or opt-out, per channel (legal-compliance LC-10).
#
# Append-only: the database refuses UPDATE always, and DELETE or TRUNCATE outside the spec and
# preview purge window (protect_consent_events); these model guards fail the same way, earlier.
# Rows are keyed by contact_hmac (an HMAC of the normalized phone or email), not by a foreign key,
# so they survive account closure and anonymization. Write them only through ConsentRecorder, which
# keeps the consumer_accounts booleans in step.
class ConsentEvent < ApplicationRecord
  CHANNELS = %w[email sms].freeze
  ACTIONS = %w[opt_in opt_out].freeze
  # bounce and complaint (slice N4): a hard bounce or a spam complaint reported by Resend's webhook.
  SOURCES = %w[signup preferences unsubscribe_link staff import keyword bounce complaint legacy_import].freeze
  PURGE_SETTING = "ambros.consent_events_purge".freeze

  SOURCE_WORDS = {
    "signup" => "When they joined",
    "preferences" => "In the app",
    "unsubscribe_link" => "Unsubscribe link",
    "staff" => "By staff",
    "import" => "Imported list",
    "legacy_import" => "Rewards migration",
    "keyword" => "Texted a reply word",
    "bounce" => "Email address doesn't work",
    "complaint" => "Marked our email as spam"
  }.freeze

  validates :channel, inclusion: { in: CHANNELS }
  validates :action, inclusion: { in: ACTIONS }
  validates :source, inclusion: { in: SOURCES }
  validates :contact_hmac, :occurred_at, presence: true
  validates :consent_text_version, :consent_text, :consent_text_sha256, presence: true, if: -> { action == "opt_in" }

  before_validation { self.consent_text_sha256 ||= Digest::SHA256.hexdigest(consent_text) if consent_text }
  before_update { raise ActiveRecord::ReadOnlyRecord, "consent_events is append-only" }
  before_destroy { raise ActiveRecord::ReadOnlyRecord, "consent_events is append-only" }

  scope :newest_first, -> { order(occurred_at: :desc, id: :desc) }

  # Keyed HMAC of a normalized phone (E.164) or email (trimmed, lowercased), under its own subkey of
  # MARKETING_CONSENT_KEY (never SECRET_KEY_BASE, and never the phone-throttle digest). The channel is
  # part of the message, so a phone and an email can't collide. nil for a blank contact.
  def self.contact_hmac(channel, value)
    return nil if value.blank?

    normalized =
      case channel.to_s
      when "sms" then value.to_s.strip
      when "email" then value.to_s.strip.downcase
      else raise ArgumentError, "unknown channel #{channel.inspect}"
      end
    OpenSSL::HMAC.hexdigest("SHA256", MarketingConsentKey.subkey(:contact_hmac), "#{channel}:#{normalized}")
  end

  # The newest event for this phone or email on this channel, whoever's account it was on.
  def self.latest_for_contact(channel, contact_hmac)
    return nil if contact_hmac.blank?

    where(channel: channel.to_s, contact_hmac: contact_hmac).newest_first.first
  end

  # The suppression list for a channel: every phone or email HMAC whose newest event is an opt-out,
  # closed accounts included.
  def self.suppressed_hmacs(channel)
    latest = select("DISTINCT ON (contact_hmac) contact_hmac, action")
             .where(channel: channel.to_s)
             .order(:contact_hmac, occurred_at: :desc, id: :desc)
    from(latest, :latest).where(latest: { action: "opt_out" }).pluck("latest.contact_hmac")
  end

  def self.suppressed?(channel, contact_hmac)
    latest_for_contact(channel, contact_hmac)&.action == "opt_out"
  end

  # Opens the database's purge window for the rest of the CURRENT transaction (SET LOCAL). It raises
  # first when PLATFORM_MODE or the database marker says production (p2.08), and the trigger still
  # refuses unless platform_runtime_markers says preview, development or test. Only
  # PreviewPiiPurgeJob (and spec cleanup) calls this.
  def self.allow_purge_in_current_transaction!(env: ENV)
    raise ArgumentError, "needs an open transaction" unless connection.transaction_open?

    PlatformMode.refuse_production!("a consent_events purge", env: env)

    connection.execute("SET LOCAL #{PURGE_SETTING} = 'on'")
  end
end
