import { describe, expect, it } from "vitest";
import {
  renderAppShellMain,
  renderPrerenderHero,
  resolvePrerenderHeroCopy,
  resolvePrerenderHeroPhoto,
} from "./heroPrerender";

const MEDIA = "https://media.ambros.example.test";

function payload(target: Record<string, unknown> | null, extra: Record<string, unknown> = {}) {
  return { site_settings: { hero_mosaic: { target, tiles: [] }, ...extra } };
}

const SAFE_TARGET = {
  id: 3,
  object_key: "poc-v1/ambros-archive/ambros-front.jpg",
  url: `${MEDIA}/poc-v1/ambros-archive/ambros-front.jpg`,
  alt_text: "The red Ambros headquarters in Harmon",
  license_status: "licensed",
  usage_scope: "open_corporate",
};

describe("build-time hero prerender resolver (fails closed)", () => {
  const preview = { mediaBaseUrl: MEDIA, platformMode: "preview" };

  it("prerenders the API's open-page safe target", () => {
    expect(resolvePrerenderHeroPhoto(payload(SAFE_TARGET), preview)).toEqual({
      url: SAFE_TARGET.url,
      alt: SAFE_TARGET.alt_text,
    });
  });

  it("omits the photo when the API filtered the target out (target: null)", () => {
    expect(resolvePrerenderHeroPhoto(payload(null), preview)).toBeNull();
  });

  it("omits the photo when the build could not fetch the payload", () => {
    expect(resolvePrerenderHeroPhoto(null, preview)).toBeNull();
    expect(resolvePrerenderHeroPhoto({}, preview)).toBeNull();
    expect(resolvePrerenderHeroPhoto({ site_settings: {} }, preview)).toBeNull();
  });

  it("omits unsafe or foreign targets", () => {
    const cases: Array<Record<string, unknown>> = [
      { ...SAFE_TARGET, url: SAFE_TARGET.url.replace("https:", "http:") },
      { ...SAFE_TARGET, url: "https://elsewhere.example.test/photo.jpg" },
      { ...SAFE_TARGET, url: "javascript:alert(1)" },
      { ...SAFE_TARGET, usage_scope: "gated_alcohol" },
      { ...SAFE_TARGET, usage_scope: "current_guam" },
      { ...SAFE_TARGET, usage_scope: undefined },
    ];
    for (const target of cases) {
      expect(resolvePrerenderHeroPhoto(payload(target), preview)).toBeNull();
    }
    // No configured media host at all: nothing is trusted.
    expect(
      resolvePrerenderHeroPhoto(payload(SAFE_TARGET), {
        mediaBaseUrl: "",
        platformMode: "preview",
      }),
    ).toBeNull();
  });

  it("requires a cleared license in production", () => {
    const production = { mediaBaseUrl: MEDIA, platformMode: "production" };
    expect(
      resolvePrerenderHeroPhoto(
        payload({ ...SAFE_TARGET, license_status: "needs_rights" }),
        production,
      ),
    ).toBeNull();
    expect(
      resolvePrerenderHeroPhoto(
        payload({ ...SAFE_TARGET, license_status: "placeholder" }),
        production,
      ),
    ).toBeNull();
    expect(resolvePrerenderHeroPhoto(payload(SAFE_TARGET), production)?.url).toBe(SAFE_TARGET.url);
  });

  it("renders the empty hero frame (headline on paper, no photo) without a safe target", () => {
    const html = renderPrerenderHero(resolvePrerenderHeroCopy(null), null);
    expect(html).toContain('<h1 class="h1" id="hero-title">Generations serving Micronesia.</h1>');
    expect(html).toContain("hero-frame--empty");
    expect(html).not.toContain("<img");
  });

  it("renders the settled photo and escapes API copy", () => {
    const copy = resolvePrerenderHeroCopy(
      payload(SAFE_TARGET, { hero_headline: 'Generations <b>"serving"</b> Micronesia.' }),
    );
    const html = renderPrerenderHero(copy, { url: SAFE_TARGET.url, alt: 'Harmon "HQ"' });
    expect(html).toContain(
      `<img class="hero-photo" src="${SAFE_TARGET.url}" alt="Harmon &quot;HQ&quot;"`,
    );
    expect(html).toContain("Generations &lt;b&gt;&quot;serving&quot;&lt;/b&gt; Micronesia.");
    expect(html).toContain("is-settled");
  });

  it("gives inner routes a neutral shell without the homepage hero", () => {
    const shell = renderAppShellMain();
    expect(shell).toMatch(/^<main>/);
    expect(shell).not.toContain("hero");
    expect(shell).not.toContain("<img");
  });
});
