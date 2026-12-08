# Ambros Inc. & Current Guam Unified Platform

Unified full-stack platform powering the **Ambros Inc.** Oceania corporate web experience (`apps/ambros`), the **Current Guam** mobile-first events & rewards PWA (`apps/current`), and the unified staff admin portal (`apps/admin`), backed by one Rails 8 JSON API (`api/`) and shared workspace packages (`packages/age-gate`, `packages/ui-tokens`).

## Workspace Structure

- `api/` — Rails 8 JSON API + PostgreSQL (Neon Singapore)
- `apps/ambros/` — Ambros Inc. Oceania corporate React + Vite + Tailwind app
- `apps/current/` — Current Guam mobile-first events & rewards React + Vite + Tailwind PWA
- `apps/admin/` — Staff administration portal (Clerk authentication + 5-role RBAC)
- `packages/age-gate/` — Shared pre-hydration 21+ DOB age-gate module
- `packages/ui-tokens/` — Shared brand design tokens

## Public Repository Policy

This repository is public. Never commit credentials, secrets, third-party supplier brand imagery, personal contact details, applicant data, or QA screenshots. All media assets live in object storage and all committed fixtures use synthetic data.
