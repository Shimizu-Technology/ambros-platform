// @ts-expect-error jsdom ships no types, and the lockfile feeds every site's Netlify rule.
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRERENDERED_ROUTES } from "./lib/routeMeta";
import { renderPage } from "./prerender";

// Runs in Node, as the build does, so the HTML is rendered with no window. Each page is then
// hydrated in a fresh jsdom by React's development build, which reports any difference.

const MEDIA = "https://media.ambros.example.test";
const OPTIONS = { mediaBaseUrl: MEDIA, platformMode: "preview" };
const PHOTO = {
  url: `${MEDIA}/harmon.jpg`,
  alt_text: 'Harmon "HQ"',
  license_status: "licensed",
  usage_scope: "open_corporate",
};
const PAYLOAD = {
  site_settings: {
    hero_headline: "Generations <b>$& serving</b> Micronesia.</script>",
    then_now_heading: "Synthetic heading from the API.",
    hero_mosaic: { target: PHOTO, tiles: [] },
    founder_media: { ...PHOTO, url: `${MEDIA}/founder.jpg` },
    team_media: { ...PHOTO, url: `${MEDIA}/team.jpg` },
    headquarters: { name: "HQ", address: "Synthetic address", phone: "(671) 000-0100" },
    accommodation_contact: "Synthetic accommodation contact",
    brand_count: 4242,
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.resetModules();
});

async function hydrate(
  path: string,
  page: { html: string; data: string },
  reduced = false,
  beforeHydrate: (root: HTMLElement) => void = () => {},
) {
  const dom = new JSDOM(
    `<!doctype html><html><head></head><body><div id="app">${page.html}</div>${page.data}</body></html>`,
    { url: `https://ambros.example.test${path}`, pretendToBeVisual: true },
  );
  const { window } = dom;
  window.scrollTo = () => {};
  const matchMedia = (query: string) => ({
    matches: reduced && query.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
  });
  window.matchMedia = matchMedia as unknown as typeof window.matchMedia;
  const globals = ["window", "document", "navigator", "HTMLElement", "Node", "Element"] as const;
  for (const key of globals) vi.stubGlobal(key, key === "window" ? window : window[key]);
  vi.stubGlobal("getComputedStyle", window.getComputedStyle);
  vi.stubGlobal("requestAnimationFrame", window.requestAnimationFrame);
  vi.stubGlobal("cancelAnimationFrame", window.cancelAnimationFrame);
  // Every API call stays pending: the page must hold its prerendered state until one answers.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const errors = vi.spyOn(console, "error");
  const recovered: unknown[] = [];

  vi.resetModules();
  const { act, createElement, StrictMode } = await import("react");
  const { hydrateRoot } = await import("react-dom/client");
  const { App } = await import("./App");
  const { preloadPageFor } = await import("./pages");
  const { readPrerenderData } = await import("./lib/prerenderData");
  const prerendered = readPrerenderData(window.document, path);
  expect(prerendered).not.toBeNull();
  await preloadPageFor(path);
  const container = window.document.getElementById("app")!;
  const heading = container.querySelector("h1");
  beforeHydrate(container);
  await act(async () => {
    hydrateRoot(container, createElement(StrictMode, null, createElement(App, { prerendered })), {
      onRecoverableError: (error) => recovered.push(error),
    });
  });
  return { window, container, heading, errors, recovered };
}

describe("prerendered pages", () => {
  it("covers the homepage, the story, the brands and the careers page", () => {
    expect(PRERENDERED_ROUTES.map((entry) => entry.pattern)).toEqual([
      "/",
      "/about",
      "/brands",
      "/careers",
    ]);
  });

  for (const { pattern } of PRERENDERED_ROUTES) {
    for (const [label, payload] of [
      ["with site settings", PAYLOAD],
      ["with the API down at build time", null],
    ] as const) {
      it(`${pattern} hydrates without a mismatch ${label}`, async () => {
        const page = await renderPage(pattern, payload, OPTIONS);
        const { container, heading, errors, recovered, window } = await hydrate(pattern, page);
        expect(recovered).toEqual([]);
        expect(errors).not.toHaveBeenCalled();
        // The very same element: React kept the prerendered page instead of redrawing it.
        expect(heading).not.toBeNull();
        expect(container.querySelector("h1")).toBe(heading);
        expect(window.document.documentElement.dataset.appReady).toBe("true");
      });
    }

    it(`${pattern} hydrates without a mismatch under reduced motion`, async () => {
      const page = await renderPage(pattern, PAYLOAD, OPTIONS);
      const { errors, recovered, container } = await hydrate(pattern, page, true);
      expect(recovered).toEqual([]);
      expect(errors).not.toHaveBeenCalled();
      const hero = container.querySelector("[data-testid=mosaic-hero]");
      if (pattern === "/") expect(hero?.getAttribute("data-hero-state")).toBe("settled");
    });
  }

  it("keeps a brand search typed before React took over", async () => {
    const page = await renderPage("/brands", null, OPTIONS);
    const { container, errors, window } = await hydrate("/brands", page, false, (root) => {
      root.querySelector("input")!.value = "synthetic";
    });
    expect(errors).not.toHaveBeenCalled();
    expect(container.querySelector("input")!.value).toBe("synthetic");
    expect(window.location.search).toBe("?q=synthetic");
  });

  it("survives a New Year between the build and the visit", async () => {
    const page = await renderPage("/about", null, OPTIONS);
    const RealDate = Date;
    vi.stubGlobal(
      "Date",
      class extends RealDate {
        getFullYear() {
          return 2099;
        }
      },
    );
    const { container, errors, recovered } = await hydrate("/about", page);
    expect(recovered).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    expect(container.querySelector(".foot-copy")?.textContent).toContain("© 2099 Ambros Inc.");
  });

  it("shows the API's wording and hero photo, escaped, with the hero settled", async () => {
    const { html, data } = await renderPage("/", PAYLOAD, OPTIONS);
    expect(html).toContain(
      "Generations &lt;b&gt;$&amp; serving&lt;/b&gt; Micronesia.&lt;/script&gt;",
    );
    expect(html).toContain("Synthetic heading from the API.");
    expect(html).toContain(
      `<img class="hero-photo" src="${PHOTO.url}" alt="Harmon &quot;HQ&quot;"`,
    );
    expect(html).toContain("hero--mosaic is-settled no-play");
    expect(data.match(/<\/script>/g)).toHaveLength(1);
  });

  it("never bakes in contact details, counts or any photo but the hero's", async () => {
    for (const { pattern } of PRERENDERED_ROUTES) {
      const { html, data } = await renderPage(pattern, PAYLOAD, OPTIONS);
      for (const live of [
        "founder.jpg",
        "team.jpg",
        "000-0100",
        "Synthetic address",
        "Synthetic accommodation contact",
        "4242",
      ]) {
        expect(html + data, `${pattern}: ${live}`).not.toContain(live);
      }
      if (pattern !== "/") expect(html + data).not.toContain("harmon.jpg");
    }
  });

  it("renders the built-in wording and an empty hero frame when the API was down", async () => {
    const { html } = await renderPage("/", null, OPTIONS);
    expect(html).toContain(">Generations serving Micronesia.</h1>");
    expect(html).toContain("hero-frame--empty");
    expect(html).not.toContain("hero-photo");
  });
});
