# Ambros site: search, sharing and the domain cutover

## One indexing switch, three signals

`SITE_INDEXABLE` (checked by `scripts/vite-indexability-plugin.mjs`) drives all three at build:

| Signal                                     | Off (preview, default)         | On (production)                                   |
| ------------------------------------------ | ------------------------------ | ------------------------------------------------- |
| `<meta name="robots">` in every built page | `noindex,nofollow`             | removed                                           |
| `X-Robots-Tag` in `dist/_headers`          | `noindex, nofollow, noarchive` | not sent                                          |
| `dist/robots.txt`                          | `Disallow: /`                  | `Allow: /` plus `Sitemap: <SITE_URL>/sitemap.xml` |

It turns on only when all of these are set for the build: `SITE_INDEXABLE=true`,
`PLATFORM_MODE=production` and an https `SITE_URL` that isn't a `shimizu-technology.com` host. A
partial configuration fails the build rather than indexing a preview. `netlify.toml` must not set
`X-Robots-Tag` itself: its headers apply to every deploy, whatever the build decided.
`pnpm check:indexability` asserts the preview build and both shapes of the switch.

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
