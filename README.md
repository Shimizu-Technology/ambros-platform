# Ambros Inc. & Current Guam Unified Platform

Unified full-stack platform powering the **Ambros Inc.** Oceania corporate web experience (`apps/ambros`), the **Current Guam** mobile-first events & rewards PWA (`apps/current`), and the unified staff admin portal (`apps/admin`), backed by one Rails 8 JSON API (`api/`) and shared workspace packages (`packages/age-gate`, `packages/ui-tokens`).

## Workspace Structure

- `api/` — Rails 8 JSON API + PostgreSQL (Neon Singapore)
- `apps/ambros/` — Ambros Inc. Oceania corporate React + Vite + Tailwind app
- `apps/current/` — Current Guam mobile-first events & rewards React + Vite + Tailwind PWA
- `apps/admin/` — Staff administration portal (Clerk authentication + 5-role RBAC)
- `packages/age-gate/` — Shared pre-hydration 21+ DOB age-gate module, used by Current Guam (`apps/current`) only. The Ambros site has no age gate (spec v8 §4.0).
- `packages/ui-tokens/` — Shared brand design tokens

## Preview Deployment Layout

| Surface          | Host                                  | Deployment Config                                                                                     | Netlify Package Directory |
| ---------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------- |
| Rails 8 API      | `ambros-api.shimizu-technology.com`   | `render.yaml` (`rootDir: api`, `preDeployCommand: bundle exec rails db:migrate platform:init_marker`) | N/A (Render Singapore)    |
| Ambros Corporate | `ambros.shimizu-technology.com`       | `apps/ambros/netlify.toml` (`base = "."`, `publish = "apps/ambros/dist"`)                             | `apps/ambros`             |
| Staff Admin      | `admin-ambros.shimizu-technology.com` | `apps/admin/netlify.toml` (`base = "."`, `publish = "apps/admin/dist"`)                               | `apps/admin`              |
| Current Guam PWA | `current.shimizu-technology.com`      | `apps/current/netlify.toml` (`base = "."`, `publish = "apps/current/dist"`)                           | `apps/current`            |

Netlify publishes these sites from the `release` branch, not `main`. A merge to `main` publishes nothing; release with `git push origin origin/main:refs/heads/release` (see `AGENTS.md` item 6). Render deploys the API from `main`.

All preview sites enforce `SITE_INDEXABLE=false`, `X-Robots-Tag: noindex, nofollow, noarchive`, `<meta name="robots" content="noindex,nofollow">`, `Disallow: /` in `robots.txt`, and `Permissions-Policy: camera=()`.

### Staff admin website links

The admin's "See it on the website" links read two build settings. When one is unset (or isn't an `http(s)` address) that site's links are hidden, never shown broken.

| Variable                | Local (`apps/admin/.env.local`) | Preview (`apps/admin/netlify.toml`)      |
| ----------------------- | ------------------------------- | ---------------------------------------- |
| `VITE_AMBROS_SITE_URL`  | `http://localhost:5173`         | `https://ambros.shimizu-technology.com`  |
| `VITE_CURRENT_SITE_URL` | `http://localhost:5175`         | `https://current.shimizu-technology.com` |

## Public Repository Policy

This repository is public. Never commit credentials, secrets, third-party supplier brand imagery, personal contact details, applicant data, or QA screenshots. All media assets live in object storage and all committed fixtures use synthetic data.
