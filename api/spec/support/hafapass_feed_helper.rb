# Synthetic HåfaPass `GET /api/v1/events` payloads (the real controller's event_json shape, trimmed)
# and a fake transport for HafapassEventsFeed. No network in specs.
module HafapassFeedHelper
  def hafapass_event(id:, title: "Synthetic HåfaPass Night #{id}", starts_at: 3.days.from_now, slug: "synthetic-night-#{id}",
                     age_restriction: "twenty_one_plus", **extra)
    {
      "id" => id,
      "title" => title,
      "slug" => slug,
      "short_description" => "Synthetic HåfaPass event #{id}.",
      "description" => "Longer synthetic description.",
      "starts_at" => starts_at.utc.iso8601(3),
      "ends_at" => (starts_at + 3.hours).utc.iso8601(3),
      "timezone" => "Pacific/Guam",
      "venue_name" => "Synthetic Hall",
      "venue_city" => "Tumon",
      "category_label" => "Nightlife",
      "age_restriction" => age_restriction,
      "status" => "published",
      "attendees_preview" => [ "Synthetic A." ],
      "organizer" => { "id" => 9, "business_name" => "Synthetic Promoter" },
      "ticket_types" => [ { "all_in_price_cents" => 2500 }, { "all_in_price_cents" => 1500 } ]
    }.merge(extra.transform_keys(&:to_s))
  end

  def hafapass_page(events, next_page: nil)
    JSON.generate("events" => events, "meta" => { "current_page" => 1, "next_page" => next_page })
  end

  # Answers each request with the next queued [status, body], or raises a queued exception.
  def fake_hafapass_transport(*answers)
    requested = []
    transport = lambda do |uri|
      requested << uri.to_s
      answer = answers.shift || [ 200, hafapass_page([]) ]
      raise answer if answer.is_a?(Exception) || (answer.is_a?(Class) && answer <= Exception)

      answer
    end
    [ transport, requested ]
  end

  def hafapass_feed(*answers, base_url: "https://api.hafapass.example.test")
    transport, = fake_hafapass_transport(*answers)
    HafapassEventsFeed.new(base_url: base_url, http_get: transport)
  end
end

RSpec.configure do |config|
  config.include HafapassFeedHelper
end
