# Ambros site: search, sharing and the domain cutover

## One indexing switch, three signals

`SITE_INDEXABLE` (checked by `scripts/vite-indexability-plugin.mjs`) drives all three at build:

| Signal                                     | Off (preview, default)         | On (production)                                   |
| ------------------------------------------ | ------------------------------ | ------------------------------------------------- |
| `<meta name="robots">` in every built page | `noindex,nofollow`             | removed                                           |
| `X-Robots-Tag` in `dist/_headers`          | `noindex, nofollow, noarchive` | not sent                                          |
| `dist/robots.txt`                          | `Disallow: /`                  | `Allow: /` plus `Sitemap: <SITE_URL>/sitemap.xml` |

It turns on only when all of these hold for the build:

- `SITE_INDEXABLE=true` and `PLATFORM_MODE=production`;
- `SITE_URL` is a bare https origin on the production allowlist (`AMBROS_PRODUCTION_HOSTS`, today
  `https://ambrosguam.com`): no path, query, port or trailing slash;
- on Netlify, `CONTEXT=production`. Deploy previews and branch deploys always build noindex, even
  on the production site with `SITE_INDEXABLE=true`.

A malformed `SITE_URL` fails every build, indexable or not, and an indexable build with a missing
or non-production `SITE_URL` fails too; there is no fallback. The guard and the build share one
rule (`parseSiteUrl` in `scripts/vite-indexability-plugin.mjs`). Without `SITE_URL`, a noindex build
uses the preview host for its canonicals and card URLs.

Always noindex, in every build: `/brands/tobacco` (its shell carries the robots meta, and
`dist/_headers` sends `X-Robots-Tag`), tobacco manufacturer and not-found brand pages (the page adds
the robots meta and drops the canonical), and the raw `/shells/*` and `/app-shell.html` files. `netlify.toml` must not set
`X-Robots-Tag` itself: its headers apply to every deploy, whatever the build decided.
`pnpm check:indexability` builds Ambros three times (preview, production, and a deploy preview of
the production site) and checks the output of each: the robots meta in every page, the `_headers`
blocks, `robots.txt`, and the canonical, sitemap, og:image and JSON-LD hosts. It also checks that
bad `SITE_URL` values fail the build. `src/routeParity.test.ts` ties `netlify.toml` to `App.tsx` and
`src/lib/routeMeta.ts`, so a route can't silently answer 404 and no old-URL rule can swallow one.

The preview `netlify.toml` pins `SITE_INDEXABLE = "false"`, and Netlify UI variables can't override
values set in that file (D-02). The production site needs its own values for `SITE_INDEXABLE`,
`PLATFORM_MODE`, `SITE_URL` and the `VITE_*` URLs, through a deploy context or site environment
variables, decided with D-01/D-02.

## Sitemap, canonicals and sharing cards

- `dist/sitemap.xml` lists the fixed routes (`src/lib/sitemap.ts`). When the build reaches the
  public API over https, it adds every published brand, event, island company and open job.
  When it can't (hermetic E2E and Lighthouse builds, or an API outage), it lists the fixed routes
  only and logs a warning; the build still passes. Tobacco never appears. The sitemap is built on
  preview too, but robots.txt only points to it when indexing is on. Redeploy after big catalog
  changes to refresh it.
- Each route has its title and description in `src/lib/routeMeta.ts`. The build writes one shell
  per route in `dist/shells/`, with those tags and its canonical link already in `<head>`, because
  WhatsApp and iMessage don't run JavaScript. `<RouteMeta>` keeps them right as visitors navigate.
  Brand and event detail pages keep their existing edge function (`netlify/edge-functions/og-meta.ts`).
- The shells of `/`, `/brands`, `/about` and `/careers` also carry the page itself, rendered at build
  time (`vite/prerenderPlugin.ts`), so it shows before the JavaScript loads. React then takes over
  that HTML and asks the API as usual; lists show their loading state until it answers. The wording
  is the API's at build time, or the built-in wording when the build can't reach it.
- The card image (`public/og-card.png`) and icons are rendered from the crest vectors by
  `scripts/render-ambros-brand-images.mjs`. No product or alcohol imagery: links unfurl outside any age
  context.

## Old ambrosguam.com URLs

`netlify.toml` has 301s from the old WordPress pages to their new homes and 410 Gone for the
injected casino pages (`/history/slot-online/`, `/careers/mpo-slot/`) and everything else under an
old page or WordPress path. Sources: the 2026-12-08 dossier (WordPress page list) and the
2026-12-10 passive security check. Every rule matches a path the new site never serves, so on the
preview host they're inert. They only matter once the domain points here. After cutover, submit
the new sitemap and request removal of the 410 paths in Search Console.

## Cutover checks (on the first production deploy)

Netlify behaviour this relies on but that can't be run locally:

- `curl -sI https://ambrosguam.com/about`: 200 with **no** `X-Robots-Tag` (the `/shells/*` noindex
  block must match only direct requests, not the rewrite target).
- `curl -sI https://ambrosguam.com/brands/tobacco` and `/shells/about.html`: `X-Robots-Tag: noindex, nofollow`.
- `curl -sI https://ambrosguam.com/history/slot-online/`, `/careers/mpo-slot/` and `/wp-content/x`: 410.
- `curl -sI https://ambrosguam.com/products/`: 301 to `/brands`.
