# A polled partner event (spec §5). Snapshots are curation candidates only: no public endpoint
# reads this table. Publishing happens when staff promote one into a curated_events row.
class ExternalEventSnapshot < ApplicationRecord
  SOURCES = %w[hafapass].freeze
  STATUSES = %w[candidate ignored promoted].freeze

  belongs_to :curated_event, optional: true
  belongs_to :decided_by_staff_user, class_name: "StaffUser", optional: true

  validates :source, inclusion: { in: SOURCES }
  validates :external_id, presence: true
  validates :status, inclusion: { in: STATUSES }
  validates :synced_at, presence: true

  scope :candidates, -> { where(status: "candidate") }

  def candidate? = status == "candidate"
  def promoted? = status == "promoted"
  def ignored? = status == "ignored"

  def payload
    payload_json.is_a?(Hash) ? payload_json : {}
  end

  def title = payload["title"].to_s.strip.presence
  def slug = payload["slug"].to_s.strip.presence

  def ends_at
    Time.iso8601(payload["ends_at"].to_s)
  rescue ArgumentError
    nil
  end

  def venue
    [ payload["venue_name"], payload["venue_city"] ].map { |part| part.to_s.strip.presence }.compact.uniq.join(", ").presence
  end

  def summary
    (payload["short_description"].presence || payload["description"].presence).to_s.strip.truncate(600).presence
  end

  # HåfaPass marks age on the event itself (`age_restriction`).
  def adults_only?
    payload["age_restriction"].to_s == "twenty_one_plus"
  end

  def age_restriction = payload["age_restriction"].to_s.presence
end
