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
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

interface HydrateOptions {
  reduced?: boolean;
  search?: string;
  /** What the visitor does before React takes over, and right after it does. */
  before?: (root: HTMLElement, window: JSDOM["window"]) => void;
  handedOff?: (root: HTMLElement) => void;
  api?: () => Promise<unknown>;
}

async function hydrate(
  path: string,
  page: { html: string; data: string },
  { reduced = false, search = "", before, handedOff, api }: HydrateOptions = {},
) {
  const dom = new JSDOM(
    `<!doctype html><html><head></head><body><div id="app">${page.html}</div>${page.data}</body></html>`,
    { url: `https://ambros.example.test${path}${search}`, pretendToBeVisual: true },
  );
  const { window } = dom;
  window.scrollTo = () => {};
  const matchMedia = (query: string) => ({
    matches: reduced && query.includes("reduce"),
    addEventListener() {},
    removeEventListener() {},
  });
  window.matchMedia = matchMedia as unknown as typeof window.matchMedia;
  const globals = [
    "window",
    "document",
    "navigator",
    "HTMLElement",
    "HTMLInputElement",
    "Node",
    "Element",
    "Event",
    "KeyboardEvent",
    "AbortController",
  ] as const;
  for (const key of globals) vi.stubGlobal(key, key === "window" ? window : window[key]);
  vi.stubGlobal("getComputedStyle", window.getComputedStyle);
  vi.stubGlobal("requestAnimationFrame", window.requestAnimationFrame);
  vi.stubGlobal("cancelAnimationFrame", window.cancelAnimationFrame);
  // By default every API call stays pending: the page must hold its prerendered state until then.
  vi.stubGlobal("fetch", vi.fn(api ?? (() => new Promise(() => {}))));
  vi.stubEnv("VITE_API_BASE_URL", "https://api.ambros.example.test");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const errors = vi.spyOn(console, "error");
  const recovered: unknown[] = [];

  vi.resetModules();
  const { act, createElement, StrictMode } = await import("react");
  const { hydrateRoot } = await import("react-dom/client");
  const { App } = await import("./App");
  const { recordEarlyInput } = await import("./lib/earlyInput");
  const { preloadPageFor } = await import("./pages");
  const { readPrerenderData } = await import("./lib/prerenderData");
  const prerendered = readPrerenderData(window.document, path);
  expect(prerendered).not.toBeNull();
  await preloadPageFor(path);
  const container = window.document.getElementById("app")!;
  const heading = container.querySelector("h1");
  const input = container.querySelector("input");
  const early = recordEarlyInput(container);
  before?.(container, window);
  let replayed: Promise<void> | undefined;
  const onReady = () => void (replayed = early.replay());
  await act(async () => {
    early.handOff();
    const app = createElement(App, { prerendered, onReady });
    hydrateRoot(container, createElement(StrictMode, null, app), {
      onRecoverableError: (error) => recovered.push(error),
    });
    handedOff?.(container);
  });
  await act(async () => replayed);
  return { window, container, heading, input, errors, recovered };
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
      const { errors, recovered, container } = await hydrate(pattern, page, { reduced: true });
      expect(recovered).toEqual([]);
      expect(errors).not.toHaveBeenCalled();
      const hero = container.querySelector("[data-testid=mosaic-hero]");
      if (pattern === "/") expect(hero?.getAttribute("data-hero-state")).toBe("settled");
    });
  }

  it("keeps a brand search typed before React took over, on a filtered link too", async () => {
    const page = await renderPage("/brands", null, OPTIONS);
    const { container, errors, recovered, window, input } = await hydrate("/brands", page, {
      search: "?q=fiji&new=1",
      before: (root, win) => {
        const box = root.querySelector("input")!;
        box.focus();
        box.value = "water";
        box.dispatchEvent(new win.Event("input", { bubbles: true }));
      },
    });
    expect(recovered).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    expect(container.querySelector("input")).toBe(input);
    expect(window.document.activeElement).toBe(input);
    expect(input!.value).toBe("water");
    expect(window.location.search).toBe("?q=water&new=1");
  });

  it("applies a filtered link's filters to the prerendered page without redrawing it", async () => {
    const page = await renderPage("/brands", null, OPTIONS);
    const { errors, recovered, input } = await hydrate("/brands", page, { search: "?q=fiji" });
    expect(recovered).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    expect(input!.value).toBe("fiji");
  });

  it("runs an early menu tap once, however often it was tapped", async () => {
    const page = await renderPage("/about", null, OPTIONS);
    const { container } = await hydrate("/about", page, {
      before: (root) => {
        for (let i = 0; i < 2; i++) root.querySelector<HTMLElement>(".menu-btn")!.click();
      },
    });
    expect(container.querySelector("[data-testid=mobile-menu]")).not.toBeNull();
  });

  it("doesn't repeat a tap React already answered", async () => {
    const page = await renderPage("/about", null, OPTIONS);
    const { container } = await hydrate("/about", page, {
      before: (root) => root.querySelector<HTMLElement>(".menu-btn")!.click(),
      handedOff: (root) => root.querySelector<HTMLElement>(".menu-btn")!.click(),
    });
    expect(container.querySelector("[data-testid=mobile-menu]")).not.toBeNull();
  });

  it("forgets an early tap once the visitor has left the page", async () => {
    const page = await renderPage("/about", null, OPTIONS);
    const { container } = await hydrate("/about", page, {
      before: (root, win) => {
        root.querySelector<HTMLElement>(".menu-btn")!.click();
        win.dispatchEvent(new win.Event("pagehide"));
      },
    });
    expect(container.querySelector("[data-testid=mobile-menu]")).toBeNull();
  });

  it("applies every early filter tap", async () => {
    const page = await renderPage("/brands", null, OPTIONS);
    const { window } = await hydrate("/brands", page, {
      before: (root) => {
        for (const name of ["New arrivals", "Guam"]) {
          [...root.querySelectorAll("button")].find((b) => b.textContent === name)!.click();
        }
      },
    });
    expect(window.location.search).toBe("?new=1&territory=guam-hq");
  });

  it("keeps each early key press on the then/now slider", async () => {
    const page = await renderPage("/", null, OPTIONS);
    const { container } = await hydrate("/", page, {
      before: (root, win) => {
        for (const key of ["End", "ArrowLeft", "ArrowLeft"]) {
          root
            .querySelector("[role=slider]")!
            .dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true }));
        }
      },
    });
    expect(container.querySelector("[role=slider]")!.getAttribute("aria-valuenow")).toBe("90");
  });

  it("keeps the build's wording and photo when the API is down", async () => {
    const page = await renderPage("/", PAYLOAD, OPTIONS);
    const { container } = await hydrate("/", page, {
      api: () => Promise.reject(new Error("down")),
    });
    expect(container.textContent).toContain("Synthetic heading from the API.");
    expect(container.querySelector(".hero-photo")?.getAttribute("src")).toBe(PHOTO.url);
    expect(container.querySelector<HTMLElement>(".play")!.hidden).toBe(true);
  });

  it("takes the photo down when the API answers that staff withdrew it", async () => {
    for (const hero_mosaic of [{ target: null, tiles: [] }, undefined]) {
      const page = await renderPage("/", PAYLOAD, OPTIONS);
      const { container } = await hydrate("/", page, {
        api: () =>
          Promise.resolve({ ok: true, json: async () => ({ site_settings: { hero_mosaic } }) }),
      });
      expect(container.querySelector(".hero-photo")).toBeNull();
    }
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
