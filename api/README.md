# Ambros Platform API (`api/`)

Rails 8.1 JSON API backed by PostgreSQL 16.

## Local Setup

1. Ensure PostgreSQL 16 is running locally.
2. Prepare the dedicated local databases (`ambros_platform_development` and `ambros_platform_test`):
   ```bash
   bundle install
   bundle exec rails db:prepare
   bundle exec rails db:seed
   ```
3. Run tests and linting:
   ```bash
   bundle exec rspec
   bundle exec rubocop
   ```

## Fail-Closed Environment Boot Guard

In production/preview (`RAILS_ENV=production` or `PLATFORM_MODE_ENFORCE=true`), startup aborts unless:

- `PLATFORM_MODE` is explicitly `preview` or `production`.
- `OTP_DELIVERY_MODE` and `EMAIL_DELIVERY_MODE` match the active mode (`sandbox`/`sandbox` with a work-domain `EMAIL_SANDBOX_TO` in preview; `sms`/`live` in production).
- The singleton PostgreSQL row in `platform_runtime_markers` matches `PLATFORM_MODE`.

Render runs `bundle exec rails db:migrate platform:init_marker` as `preDeployCommand` (see `../render.yaml`) so the database marker is initialized idempotently before Puma boots. `PlatformRuntimeMarker.ensure!` refuses to overwrite an existing different environment marker.
