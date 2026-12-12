#!/usr/bin/env bash
# Netlify `ignore` command for one site (each app's netlify.toml [build] ignore line).
# Usage: bash scripts/netlify-ignore.sh <path>...   (paths from the repo root)
#
# Exit 0 tells Netlify to skip the build; any other exit builds. A production deploy costs
# credits, so a merge that touches none of the site's paths (the app, the workspace packages
# it imports, the root build config, the scripts its build loads) is skipped. When the answer
# is in any doubt (no previous deploy commit, a commit missing from the clone, git failing)
# the site builds. `pnpm check:netlify-ignore` tests every app's line.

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

git diff --quiet "$from" "$to" -- "$@"
case $? in
  0)
    echo "netlify-ignore: skip (nothing changed in $from..$to under: $*)"
    exit 0
    ;;
  1)
    echo "netlify-ignore: changed in $from..$to:"
    git diff --name-only "$from" "$to" -- "$@" | sed -n '1,20p'
    build "this site's files changed"
    ;;
  *)
    build "git diff failed"
    ;;
esac
