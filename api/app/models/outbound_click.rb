# One tap on a partner event link (HåfaPass or HafaGolf). Holds no IP address, user agent string,
# account or other personal data: only the event, where it sent the visitor, when, and a coarse
# bucket (Guam hour + device class) for reporting.
class OutboundClick < ApplicationRecord
  TARGET_TYPES = %w[CuratedEvent].freeze
  DEVICE_CLASSES = %w[phone tablet desktop other].freeze

  validates :target_type, inclusion: { in: TARGET_TYPES }
  validates :target_id, :destination_url, :clicked_at, :anonymized_bucket, presence: true

  # "2026-12-11T19|phone": the Guam hour of the click and a device class. Never the raw agent.
  def self.bucket_for(at:, user_agent:)
    hour = at.in_time_zone("Pacific/Guam").strftime("%Y-%m-%dT%H")
    "#{hour}|#{device_class(user_agent)}"
  end

  def self.device_class(user_agent)
    ua = user_agent.to_s
    return "other" if ua.empty?
    return "tablet" if ua.match?(/iPad|Tablet/i)
    return "phone" if ua.match?(/iPhone|Android.*Mobile|Mobile/i)
    return "desktop" if ua.match?(/Windows|Macintosh|X11|Linux|CrOS/i)

    "other"
  end
end
