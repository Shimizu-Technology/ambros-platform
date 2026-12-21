// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  announcementsUrl,
  brandDetailUrl,
  logoUrlOf,
  brandSlugFromPath,
  contactDesksUrl,
  resetEarlyRequests,
  siteSettingsUrl,
  startEarlyRequests,
  takeEarlyResponse,
} from "./earlyRequests";
import { fetchPublicEventDetail } from "./communityEvents";
import { fetchPublicBrandDetail } from "./brands";
import { fetchPublicContactDesks } from "./contactDesks";
import { fetchPublicAnnouncements } from "./oceania";
import { fetchPublicSiteSettings } from "./siteSettings";

const API = "https://api.example.test";

afterEach(() => {
  resetEarlyRequests();
  document.head.querySelectorAll('link[rel="preload"]').forEach((el) => el.remove());
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stubFetch(body: unknown = {}) {
  // Each call gets its own Response: a body can only be read once.
  const fetchMock = vi.fn<typeof fetch>(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("early requests for a brand page", () => {
  it("knows a brand page from a division page or any other page", () => {
    expect(brandSlugFromPath("/brands/synthetic-reef-lager")).toBe("synthetic-reef-lager");
    expect(brandSlugFromPath("/brands/Synthetic-Reef-Lager/")).toBe("synthetic-reef-lager");
    expect(brandSlugFromPath("/brands/beer")).toBeNull();
    expect(brandSlugFromPath("/brands/tobacco")).toBeNull();
    expect(brandSlugFromPath("/brands")).toBeNull();
    expect(brandSlugFromPath("/brands/a/b")).toBeNull();
    expect(brandSlugFromPath("/brands/%E0%A4%A")).toBeNull();
    expect(brandSlugFromPath("/")).toBeNull();
  });

  it("asks for the brand, the desks and the frame's data at once, only on a brand page over HTTPS", () => {
    const fetchMock = stubFetch();
    startEarlyRequests("/brands/beer", API);
    startEarlyRequests("/careers", API);
    startEarlyRequests("/brands/synthetic-reef-lager", "http://api.example.test");
    expect(fetchMock).not.toHaveBeenCalled();

    startEarlyRequests("/brands/synthetic-reef-lager", API);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      brandDetailUrl(API, "synthetic-reef-lager"),
      contactDesksUrl(API),
      siteSettingsUrl(API),
      announcementsUrl(API),
    ]);
  });

  it("hands each response out once", () => {
    stubFetch();
    startEarlyRequests("/brands/synthetic-reef-lager", API);
    const url = brandDetailUrl(API, "synthetic-reef-lager");
    expect(takeEarlyResponse(url)).not.toBeNull();
    expect(takeEarlyResponse(url)).toBeNull();
  });

  it("drops a response the page didn't claim in time", () => {
    vi.useFakeTimers();
    stubFetch();
    startEarlyRequests("/brands/synthetic-reef-lager", API);
    vi.advanceTimersByTime(16_000);
    expect(takeEarlyResponse(brandDetailUrl(API, "synthetic-reef-lager"))).toBeNull();
  });

  it("lets each loader use its early response instead of asking again", async () => {
    const fetchMock = stubFetch({
      brand: { slug: "synthetic-reef-lager" },
      contact_desks: [],
      site_settings: {},
      announcements: [],
    });
    startEarlyRequests("/brands/synthetic-reef-lager", API);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    const detail = await fetchPublicBrandDetail("synthetic-reef-lager", API);
    const desks = await fetchPublicContactDesks(API);
    const settings = await fetchPublicSiteSettings(API);
    const notices = await fetchPublicAnnouncements({ baseUrl: API });
    expect(detail.status).toBe("ok");
    expect(desks.status).toBe("ok");
    expect(settings).not.toBeNull();
    expect(notices).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // A retry asks again, and so does a branch's own notice list.
    await fetchPublicBrandDetail("synthetic-reef-lager", API);
    await fetchPublicAnnouncements({ baseUrl: API, branchSlug: "saipan-marpac" });
    expect(fetchMock.mock.calls.slice(4).map(([url]) => url)).toEqual([
      brandDetailUrl(API, "synthetic-reef-lager"),
      `${announcementsUrl(API)}?branch_slug=saipan-marpac`,
    ]);
  });

  it("preloads the brand's logo once the early response lands, and the page still reads it", async () => {
    const logo = "https://media.example.test/brands/reef.png";
    stubFetch({ brand: { slug: "synthetic-reef-lager", logo_media: { url: logo } } });
    window.history.replaceState(null, "", "/brands/synthetic-reef-lager");
    startEarlyRequests("/brands/synthetic-reef-lager", API);
    await vi.waitFor(() => {
      const link = document.head.querySelector<HTMLLinkElement>('link[rel="preload"][as="image"]');
      expect(link?.getAttribute("href")).toBe(logo);
      expect(link?.getAttribute("fetchpriority")).toBe("high");
    });
    const detail = await fetchPublicBrandDetail("synthetic-reef-lager", API);
    expect(detail.status === "ok" && detail.data.brand.slug).toBe("synthetic-reef-lager");
  });

  it("skips the logo preload when the visitor has left the brand page before the answer", async () => {
    const logo = "https://media.example.test/brands/reef.png";
    let answer!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((input) =>
        String(input).includes("/brands/")
          ? new Promise<Response>((resolve) => (answer = resolve))
          : Promise.resolve(new Response("{}")),
      ),
    );
    window.history.replaceState(null, "", "/brands/synthetic-reef-lager");
    startEarlyRequests("/brands/synthetic-reef-lager", API);
    window.history.replaceState(null, "", "/careers");
    answer(
      new Response(
        JSON.stringify({ brand: { slug: "synthetic-reef-lager", logo_media: { url: logo } } }),
      ),
    );
    // Let the response and its clone settle before looking.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.head.querySelector('link[rel="preload"][as="image"]')).toBeNull();
  });

  it("preloads only https logos, and nothing for a brand without one", () => {
    expect(logoUrlOf({ brand: { logo_media: { url: "https://m.example.test/a.png" } } })).toBe(
      "https://m.example.test/a.png",
    );
    expect(logoUrlOf({ brand: { logo_media: { url: "http://m.example.test/a.png" } } })).toBeNull();
    expect(logoUrlOf({ brand: { logo_media: null } })).toBeNull();
    expect(logoUrlOf(null)).toBeNull();
  });

  it("never preloads an image for a tobacco listing, which the page shows without one", () => {
    const logo_media = { url: "https://m.example.test/leaf.png" };
    expect(logoUrlOf({ brand: { is_tobacco_corporate_only: true, logo_media } })).toBeNull();
    expect(logoUrlOf({ brand: { category_slug: "tobacco", logo_media } })).toBeNull();
    expect(logoUrlOf({ brand: { category_slug: "beer", logo_media } })).toBe(logo_media.url);
  });

  it("fills in the lists and sharing tags a brand-only answer leaves out", async () => {
    stubFetch({ brand: { slug: "synthetic-reef-lager", name: "Synthetic Reef Lager" } });
    const detail = await fetchPublicBrandDetail("synthetic-reef-lager", API);
    expect(detail.status).toBe("ok");
    if (detail.status !== "ok") return;
    expect(detail.data.territories).toEqual([]);
    expect(detail.data.service_markets).toEqual([]);
    expect(detail.data.related_brands).toEqual([]);
    expect(detail.data.og.og_title).toBe("Synthetic Reef Lager · Ambros Inc.");
    expect(detail.data.og.og_description).toBe("");
  });

  it("reports a failed early request as the page's usual error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("offline"))),
    );
    startEarlyRequests("/brands/synthetic-reef-lager", API);
    const detail = await fetchPublicBrandDetail("synthetic-reef-lager", API);
    expect(detail.status).toBe("error");
  });
});

describe("early requests for an event page", () => {
  it("shares the opening request with the page, then fetches again on retry", async () => {
    const fetchMock = stubFetch({ event: { slug: "cleanup", media: null } });
    startEarlyRequests("/events", API);
    startEarlyRequests("/events/%E0%A4%A", API);
    startEarlyRequests("/events/cleanup/more", API);
    expect(fetchMock).not.toHaveBeenCalled();

    startEarlyRequests("/events/Clean%75p/", API);
    const url = `${API}/api/v1/public/events/cleanup?site_scope=ambros`;
    expect(fetchMock.mock.calls.map(([input]) => input)).toEqual([
      url,
      siteSettingsUrl(API),
      announcementsUrl(API),
    ]);
    const result = await fetchPublicEventDetail("cleanup", API);
    expect(result.data?.event.slug).toBe("cleanup");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(document.head.querySelector('link[as="image"]')).toBeNull();

    await fetchPublicEventDetail("cleanup", API);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(url);
  });

  it("preloads the event photo before the page reads the response", async () => {
    const url = "https://media.example.test/cleanup.jpg";
    stubFetch({ event: { media: { url } } });
    window.history.replaceState(null, "", "/events/cleanup");
    startEarlyRequests("/events/cleanup", API);
    await vi.waitFor(() => {
      const photo = document.head.querySelector('link[rel="preload"][as="image"]');
      expect(photo?.getAttribute("href")).toBe(url);
      expect(photo?.getAttribute("fetchpriority")).toBe("high");
    });
    expect((await fetchPublicEventDetail("cleanup", API)).data?.event.media?.url).toBe(url);
  });
});
