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
    applicant_privacy_notice: "Synthetic applicant notice from the build.",
    founder_media: { ...PHOTO, url: `${MEDIA}/founder.jpg` },
    team_media: { ...PHOTO, url: `${MEDIA}/team.jpg` },
    headquarters: { name: "HQ", address: "Synthetic address", phone: "(671) 000-0100" },
    accommodation_contact: "Synthetic accommodation contact",
    brand_count: 4242,
  },
};

// A page left mounted keeps its timers (the hero waits 2.5 s for its mosaic), and they would fire in
// the middle of a later test.
let unmount: (() => Promise<void>) | null = null;
let actClick: (el: HTMLElement) => Promise<void>;

afterEach(async () => {
  await unmount?.();
  unmount = null;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
});

interface HydrateOptions {
  reduced?: boolean;
  search?: string;
  /** What the visitor does before React takes over, and while it is doing so. */
  before?: (root: HTMLElement, window: JSDOM["window"]) => void;
  whileHydrating?: (root: HTMLElement) => void;
  api?: () => Promise<unknown>;
}

async function hydrate(
  path: string,
  page: { html: string; data: string },
  { reduced = false, search = "", before, whileHydrating, api }: HydrateOptions = {},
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
    "PointerEvent",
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
  const { flushSync } = await import("react-dom");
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
  actClick = (el) => act(async () => el.click());
  const onReady = () => early.replay(flushSync);
  await act(async () => {
    const app = createElement(App, { prerendered, onReady });
    const reactRoot = hydrateRoot(container, createElement(StrictMode, null, app), {
      onRecoverableError: (error) => recovered.push(error),
    });
    unmount = async () => {
      await act(async () => reactRoot.unmount());
      window.close();
    };
    whileHydrating?.(container);
  });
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

  it("opens the menu once for taps on both sides of React taking over", async () => {
    const page = await renderPage("/about", null, OPTIONS);
    const { container } = await hydrate("/about", page, {
      before: (root) => root.querySelector<HTMLElement>(".menu-btn")!.click(),
      whileHydrating: (root) => root.querySelector<HTMLElement>(".menu-btn")!.click(),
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

  const chip = (root: HTMLElement, name: string) =>
    [...root.querySelectorAll("button")].find((button) => button.textContent === name)!;
  /** Runs `then` at the first chance after the replay has tapped `button`. */
  const afterReplayOf = (button: HTMLElement, then: () => void) => {
    button.click = () => {
      HTMLElement.prototype.click.call(button);
      queueMicrotask(then);
    };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
  const type = (win: JSDOM["window"], box: HTMLInputElement, text: string) => {
    const { set } = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!;
    set!.call(box, text);
    box.dispatchEvent(new win.Event("input", { bubbles: true }));
  };
  const point = (
    win: JSDOM["window"],
    area: Element,
    type: "pointerdown" | "pointermove" | "pointerup",
    clientX: number,
  ) =>
    area.dispatchEvent(
      new win.PointerEvent(type, { pointerId: 7, pointerType: "touch", clientX, bubbles: true }),
    );
  const dragArea = (root: HTMLElement) => {
    const area = root.querySelector<HTMLElement>("[data-testid=then-now]")!;
    area.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 50 }) as DOMRect;
    return area;
  };
  const sliderAt = (root: HTMLElement) =>
    root.querySelector("[role=slider]")!.getAttribute("aria-valuenow");

  it("ends on the last filter tapped, even one tapped before", async () => {
    const page = await renderPage("/brands", null, OPTIONS);
    const { window } = await hydrate("/brands", page, {
      before: (root) => {
        for (const name of ["Guam", "Saipan", "Guam"]) chip(root, name).click();
      },
    });
    expect(window.location.search).toBe("?territory=guam-hq");
  });

  it("switches a filter on and off again in the order it was tapped", async () => {
    const page = await renderPage("/brands", null, OPTIONS);
    const { window } = await hydrate("/brands", page, {
      before: (root) => {
        for (const name of ["New arrivals", "Guam", "New arrivals"]) chip(root, name).click();
      },
    });
    expect(window.location.search).toBe("?territory=guam-hq");
  });

  it("clears a link's search when the visitor emptied the box", async () => {
    const page = await renderPage("/brands", null, OPTIONS);
    const { window, input } = await hydrate("/brands", page, {
      search: "?q=fiji",
      before: (root, win) => {
        type(win, root.querySelector("input")!, "w");
        type(win, root.querySelector("input")!, "");
      },
    });
    expect(input!.value).toBe("");
    expect(window.location.search).toBe("");
  });

  it("never puts older text over what the visitor typed since", async () => {
    const page = await renderPage("/brands", null, OPTIONS);
    const { window, input } = await hydrate("/brands", page, {
      before: (root, win) => {
        const box = root.querySelector("input")!;
        chip(root, "New arrivals").click();
        type(win, box, "tea");
        afterReplayOf(chip(root, "New arrivals"), () => type(win, box, "water"));
      },
    });
    await settle();
    expect(input!.value).toBe("water");
    expect(new URLSearchParams(window.location.search).get("q")).toBe("water");
  });

  it("keeps slider keys in order when some land while React is taking over", async () => {
    const page = await renderPage("/", null, OPTIONS);
    const press = (root: HTMLElement, key: string) =>
      root
        .querySelector("[role=slider]")!
        .dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    const { container } = await hydrate("/", page, {
      before: (root) => press(root, "ArrowRight"),
      whileHydrating: (root) => press(root, "Home"),
    });
    expect(sliderAt(container)).toBe("0");
  });

  it("leaves a released drag where it ended, not following the pointer", async () => {
    const page = await renderPage("/", null, OPTIONS);
    const { container, window } = await hydrate("/", page, {
      before: (root, win) => {
        const area = dragArea(root);
        point(win, area, "pointerdown", 30);
        point(win, area, "pointermove", 80);
        point(win, area, "pointerup", 80);
      },
    });
    expect(sliderAt(container)).toBe("80");
    point(window, dragArea(container), "pointermove", 10);
    await settle();
    expect(sliderAt(container)).toBe("80");
  });

  it("ends where the drag was let go, after a key pressed during it", async () => {
    const page = await renderPage("/", null, OPTIONS);
    const { container } = await hydrate("/", page, {
      before: (root, win) => {
        const area = dragArea(root);
        point(win, area, "pointerdown", 30);
        root
          .querySelector("[role=slider]")!
          .dispatchEvent(new win.KeyboardEvent("keydown", { key: "End", bubbles: true }));
        point(win, area, "pointerup", 30);
      },
    });
    expect(sliderAt(container)).toBe("30");
  });

  it("lets go of a drag released in the middle of the replay", async () => {
    const page = await renderPage("/", null, OPTIONS);
    const { container, window } = await hydrate("/", page, {
      before: (root, win) => {
        const menu = root.querySelector<HTMLElement>(".menu-btn")!;
        const area = dragArea(root);
        menu.click();
        point(win, area, "pointerdown", 70);
        afterReplayOf(menu, () => point(win, area, "pointerup", 70));
      },
    });
    await settle();
    expect(sliderAt(container)).toBe("70");
    point(window, dragArea(container), "pointermove", 10);
    await settle();
    expect(sliderAt(container)).toBe("70");
  });

  it("shows a page's baked wording on that page only", async () => {
    const page = await renderPage("/careers", PAYLOAD, OPTIONS);
    const { container } = await hydrate("/careers", page, {
      api: () => Promise.reject(new Error("down")),
    });
    const baked = "Synthetic applicant notice from the build.";
    expect(container.textContent).toContain(baked);
    // Loaded up front, so it can't finish outside act().
    await (await import("./pages")).preloadPageFor("/privacy");
    await actClick(container.querySelector<HTMLElement>("footer a[href='/privacy']")!);
    await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toMatch(/Privacy/));
    expect(container.textContent).not.toContain(baked);
    expect(container.textContent).toContain("encrypted at rest");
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

  it.each([
    ["an empty mosaic", { target: null, tiles: [] }],
    ["no mosaic", undefined],
  ])("takes the photo down when the API answers with %s", async (_answer, hero_mosaic) => {
    const page = await renderPage("/", PAYLOAD, OPTIONS);
    const { container } = await hydrate("/", page, {
      api: () =>
        Promise.resolve({ ok: true, json: async () => ({ site_settings: { hero_mosaic } }) }),
    });
    expect(container.querySelector(".hero-photo")).toBeNull();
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
