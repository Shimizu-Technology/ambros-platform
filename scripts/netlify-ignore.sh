#!/usr/bin/env bash
# Netlify `ignore` command for one site (each app's netlify.toml [build] ignore line).
# Usage: bash scripts/netlify-ignore.sh <path>...   (paths from the repo root)
#
# Exit 0 tells Netlify to skip the build; any other exit builds. A production deploy costs
# credits, so a merge that touches none of the site's paths (the app, the workspace packages
# it imports, the root build config, the scripts its build loads) is skipped. When the answer
# is in any doubt (no previous deploy commit, a commit missing from the clone, git failing)
# the site builds. A change to only pnpm-lock.yaml or the root package.json goes to
# scripts/netlify-lockfile-scope.mjs, which skips when it reaches only test tools the build doesn't
# load. `pnpm check:netlify-ignore` tests every app's line.

build() {
  echo "netlify-ignore: build ($1)"
  exit 1
}

[ "$#" -gt 0 ] || build "no paths given"
root=$(git rev-parse --show-toplevel 2>/dev/null) || build "not inside a git clone"
cd "$root" || build "cannot enter $root"

from=${CACHED_COMMIT_REF:-}
to=${COMMIT_REF:-}
[ -n "$from" ] || build "CACHED_COMMIT_REF is empty (first deploy or no cache)"
[ -n "$to" ] || build "COMMIT_REF is empty"
[ "$from" != "$to" ] || build "CACHED_COMMIT_REF equals COMMIT_REF (retry or cache-cleared deploy)"
git cat-file -e "$from^{commit}" 2>/dev/null || build "previous deploy commit $from is not in this clone"
git cat-file -e "$to^{commit}" 2>/dev/null || build "commit $to is not in this clone"

changed=$(git diff --name-only "$from" "$to" -- "$@") || build "git diff failed"
if [ -z "$changed" ]; then
  echo "netlify-ignore: skip (nothing changed in $from..$to under: $*)"
  exit 0
fi
echo "netlify-ignore: changed in $from..$to:"
printf '%s\n' "$changed" | sed -n '1,20p'

# Anything besides the root lockfile and package.json builds. When only those changed, the
# helper reads both commits' copies and skips only if no change reaches this site's build
# (a test-tool bump, say). It exits non-zero on any doubt, and a missing node builds too.
if printf '%s\n' "$changed" | grep -qvxE 'pnpm-lock\.yaml|package\.json'; then
  build "this site's files changed"
fi
command -v node >/dev/null 2>&1 || build "node is not available to read the lockfile"
if node scripts/netlify-lockfile-scope.mjs "$from" "$to" "$@"; then
  echo "netlify-ignore: skip (only dependencies this site's build doesn't use changed)"
  exit 0
fi
build "this site's dependencies changed, or the lockfile check couldn't tell"
