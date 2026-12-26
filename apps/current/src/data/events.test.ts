import { describe, expect, it, vi } from "vitest";
import {
  createLiveEventsClient,
  eventFromApi,
  priceLabel,
  timeRangeLabel,
  type ApiCurrentEvent,
} from "./events";
import { filterEvents } from "../lib/events";
import { guamTime } from "../lib/time";

const BASE = "https://api.example.invalid";

function row(overrides: Partial<ApiCurrentEvent> = {}): ApiCurrentEvent {
  return {
    id: 7,
    slug: "hafapass-oak-smoke",
    title: "Oak & Smoke",
    starts_at: new Date(guamTime(2026, 12, 11, 18)).toISOString(),
    ends_at: new Date(guamTime(2026, 12, 11, 21)).toISOString(),
    timezone: "Pacific/Guam",
    venue: "Synthetic Hall, Tumon",
    summary: "Bourbon pairings.",
    source_kind: "hafapass",
    age_gate_21: true,
    giveaway: false,
    is_sample: false,
    outbound_path: "/api/v1/public/outbound/events/7",
    ...overrides,
  };
}

describe("event photo and price (slice W4)", () => {
  const MEDIA = "https://media.example.invalid";

  it("maps the photo on the media origin and the lowest ticket price", () => {
    const event = eventFromApi(
      row({
        media: { url: `${MEDIA}/events/oak.jpg`, alt_text: "Bourbon flight on a bar" },
        price_from_cents: 1500,
      }),
      BASE,
      MEDIA,
    );
    expect(event.photo).toEqual({
      path: "",
      url: `${MEDIA}/events/oak.jpg`,
      alt: "Bourbon flight on a bar",
      framed: true,
    });
    expect(event.priceLabel).toBe("From $15");
    expect(event.isFree).toBeUndefined();
  });

  it("drops a photo off the media origin and leaves out a missing price", () => {
    const event = eventFromApi(
      row({ media: { url: "https://evil.example.invalid/x.jpg", alt_text: "x" } }),
      BASE,
      MEDIA,
    );
    expect(event.photo).toBeUndefined();
    expect(event.priceLabel).toBeUndefined();
  });

  it("accepts sample images only on the media origin and prefers staff media", () => {
    const image = { imageUrl: MEDIA + "/sample.jpg", imageAlt: "Shore" };
    expect(eventFromApi(row(image), BASE, MEDIA).photo?.alt).toBe("Shore");
    expect(eventFromApi(row(image), BASE, BASE).photo).toBeUndefined();
    const media = { url: MEDIA + "/staff.jpg", alt_text: "Sunset" };
    expect(eventFromApi(row({ ...image, media }), BASE, MEDIA).photo?.alt).toBe("Sunset");
  });

  it("prefers public snake_case fields and falls back to camelCase", () => {
    const fallback = { noAlcoholServed: true, imageUrl: MEDIA + "/old.jpg", imageAlt: "Old" };
    expect(eventFromApi(row(fallback), BASE, MEDIA)).toMatchObject({
      noAlcoholServed: true,
      photo: { url: fallback.imageUrl, alt: "Old" },
    });
    const current = { no_alcohol_served: false, image_url: MEDIA + "/new.jpg", image_alt: "New" };
    expect(eventFromApi(row({ ...fallback, ...current }), BASE, MEDIA)).toMatchObject({
      noAlcoholServed: false,
      photo: { url: current.image_url, alt: "New" },
    });
    expect(
      eventFromApi(row({ image_url: BASE + "/blocked.jpg" }), BASE, MEDIA).photo,
    ).toBeUndefined();
  });

  it("words prices plainly", () => {
    expect(priceLabel(0)).toBe("Free");
    expect(priceLabel(1550)).toBe("From $15.50");
    expect(priceLabel(null)).toBeUndefined();
    expect(priceLabel(-5)).toBeUndefined();
    expect(eventFromApi(row({ price_from_cents: 0 }), BASE, MEDIA).isFree).toBe(true);
  });
});

describe("live events client", () => {
  it("reads the curated feed and sends partner links through the click counter", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            events: [
              row(),
              row({ id: 8, source_kind: "curated", outbound_path: null, giveaway: true }),
            ],
          }),
          {
            status: 200,
          },
        ),
    );
    const events = await createLiveEventsClient(
      BASE,
      fetchImpl as unknown as typeof fetch,
    ).listEvents();

    expect(fetchImpl).toHaveBeenCalledWith(
      `${BASE}/api/v1/public/current_events`,
      expect.anything(),
    );
    expect(events[0]).toMatchObject({
      id: "7",
      adultOnly: true,
      venue: "Synthetic Hall, Tumon",
      timeLabel: "6 PM – 9 PM",
      link: {
        type: "hafapass",
        label: "Get tickets on HåfaPass",
        url: `${BASE}/api/v1/public/outbound/events/7`,
      },
    });
    expect(events[1]).toMatchObject({ id: "8", isGiveaway: true, link: { type: "calendar" } });
    expect(events[1]!.link.url).toBeUndefined();
  });

  it("fails (so the screen shows its calm state) on a non-2xx answer or a bad payload", async () => {
    const down = vi.fn(async () => new Response("nope", { status: 503 }));
    await expect(
      createLiveEventsClient(BASE, down as unknown as typeof fetch).listEvents(),
    ).rejects.toThrow();
    const odd = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    await expect(
      createLiveEventsClient(BASE, odd as unknown as typeof fetch).listEvents(),
    ).rejects.toThrow();
  });

  it("keeps a partner event's source without a link: listed under its chip, not tappable", () => {
    const golf = eventFromApi(row({ source_kind: "hafagolf", outbound_path: null }), BASE);
    expect(golf.source).toBe("hafagolf");
    expect(golf.link.url).toBeUndefined();
    expect(filterEvents([golf], "hafagolf", guamTime(2026, 12, 10, 12)).map((e) => e.id)).toEqual([
      "7",
    ]);
  });

  it("gives up at the deadline when the feed stalls, so the Events tab reaches its retry state", async () => {
    let aborted = false;
    const stalled = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>(() => {
          init?.signal?.addEventListener("abort", () => {
            aborted = true;
          });
        }),
    );
    await expect(
      createLiveEventsClient(BASE, stalled as unknown as typeof fetch, 20).listEvents(),
    ).rejects.toThrow("events deadline");
    expect(aborted).toBe(true);
  });

  it("never links anywhere but the API's own outbound path", () => {
    expect(
      eventFromApi(row({ outbound_path: "https://evil.example.invalid/x" }), BASE).link,
    ).toEqual({
      type: "calendar",
      label: "Add to calendar",
    });
    expect(
      eventFromApi(
        row({ source_kind: "hafagolf", outbound_path: "/api/v1/public/outbound/events/7" }),
        BASE,
      ).link,
    ).toMatchObject({ type: "hafagolf", label: "Register on HafaGolf" });
  });

  it("carries the end time so a finished event drops off, and leaves out a missing one", () => {
    const ev = eventFromApi(row(), BASE);
    expect(ev.endsAt).toBe(new Date(guamTime(2026, 12, 11, 21)).toISOString());
    expect(filterEvents([ev], "all", guamTime(2026, 12, 11, 20))).toHaveLength(1);
    expect(filterEvents([ev], "all", guamTime(2026, 12, 11, 22))).toHaveLength(0);
    expect(eventFromApi(row({ ends_at: null }), BASE).endsAt).toBeUndefined();
  });

  it("labels a one-day range, else just the start", () => {
    expect(timeRangeLabel(guamTime(2026, 12, 11, 19), guamTime(2026, 12, 11, 22))).toBe(
      "7 PM – 10 PM",
    );
    expect(timeRangeLabel(guamTime(2026, 12, 11, 21), guamTime(2026, 12, 12, 2))).toBe("9 PM");
    expect(timeRangeLabel(guamTime(2026, 12, 11, 7, 30), null)).toBe("7:30 AM");
  });
});
